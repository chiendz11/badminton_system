import {
  createM2mTokenClient,
  M2M_AUDIENCES,
  M2M_SCOPES,
  type M2mCredentials,
} from "@badminton/auth-contracts";
import {
  DependencyUnavailableError,
  type AudienceDirectory,
  type EmailDirectory,
  type EmailLookup,
  type SuperAdminDirectory,
  type TargetAudience,
} from "./directories";

export type IdentityRole = "user" | "center_manager" | "super_admin";
export interface IdentityContact {
  userId: string;
  email: string;
  displayName: string;
  isActive: boolean;
  isVerified: boolean;
}
export interface IdentityDirectoryEntry {
  userId: string;
  displayName: string | null;
  role: IdentityRole;
  isActive: boolean;
}

const PAGE_SIZE = 500;
/** Stops a misbehaving cursor from looping forever (500 × 2000 = 1M users). */
const MAX_PAGES = 2000;
const CONTACT_CACHE_MAX = 10_000;

/**
 * Calls Identity's internal recipient endpoints (contracts/identity/openapi.json):
 * `GET /internal/identity/users/{id}/contact` and `GET /internal/identity/users`
 * with one M2M token for badminton-identity-api.
 */
export class IdentityDirectoryClient {
  private readonly token: () => Promise<string>;

  constructor(
    private readonly origin: string,
    credentials: M2mCredentials,
    private readonly transport: typeof fetch = fetch,
  ) {
    this.token = createM2mTokenClient(
      credentials,
      M2M_AUDIENCES.identity,
      [M2M_SCOPES.identityUsersContactRead, M2M_SCOPES.identityUsersDirectoryRead].join(" "),
      transport,
    );
  }

  /** Returns the parsed body, or null when Identity answers 400/404 (no such account). */
  private async get(path: string, query: Record<string, string> = {}) {
    let token: string;
    try {
      token = await this.token();
    } catch {
      throw new DependencyUnavailableError("Không lấy được service token từ Identity");
    }
    const url = new URL(path, this.origin);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
    let response: Response;
    try {
      response = await this.transport(url.href, {
        headers: { Authorization: "Bearer " + token, Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      });
    } catch {
      throw new DependencyUnavailableError("Identity không phản hồi");
    }
    if (response.status === 404 || response.status === 400) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new DependencyUnavailableError(`Identity trả ${response.status}`);
    }
    try {
      return (await response.json()) as Record<string, unknown>;
    } catch {
      throw new DependencyUnavailableError("Identity trả dữ liệu không phải JSON");
    }
  }

  async contact(userId: string): Promise<IdentityContact | null> {
    const body = await this.get(`/internal/identity/users/${encodeURIComponent(userId)}/contact`);
    if (!body) return null;
    if (
      body.userId !== userId ||
      typeof body.email !== "string" ||
      typeof body.isActive !== "boolean" ||
      typeof body.isVerified !== "boolean"
    )
      throw new DependencyUnavailableError("Identity trả thông tin liên hệ không hợp lệ");
    return {
      userId,
      email: body.email,
      displayName: typeof body.displayName === "string" ? body.displayName : "",
      isActive: body.isActive,
      isVerified: body.isVerified,
    };
  }

  /** Every user matching the filter, following `nextCursor` across all pages. */
  async listUsers(filter: { role?: IdentityRole; isActive?: boolean }): Promise<IdentityDirectoryEntry[]> {
    const users: IdentityDirectoryEntry[] = [];
    const seenCursors = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query: Record<string, string> = { limit: String(PAGE_SIZE) };
      if (filter.role) query.role = filter.role;
      if (filter.isActive !== undefined) query.isActive = String(filter.isActive);
      if (cursor) query.cursor = cursor;
      const body = await this.get("/internal/identity/users", query);
      if (
        !body ||
        !Array.isArray(body.items) ||
        (body.nextCursor !== null && typeof body.nextCursor !== "string")
      )
        throw new DependencyUnavailableError("Identity trả danh sách người dùng không hợp lệ");
      for (const item of body.items as Array<Record<string, unknown>>) {
        if (typeof item?.userId !== "string" || typeof item.isActive !== "boolean" || typeof item.role !== "string")
          throw new DependencyUnavailableError("Identity trả danh sách người dùng không hợp lệ");
        users.push({
          userId: item.userId,
          displayName: typeof item.displayName === "string" ? item.displayName : null,
          role: item.role as IdentityRole,
          isActive: item.isActive,
        });
      }
      cursor = body.nextCursor as string | null;
      if (!cursor) return users;
      if (seenCursors.has(cursor)) throw new DependencyUnavailableError("Identity trả lại cursor đã dùng");
      seenCursors.add(cursor);
    }
    throw new DependencyUnavailableError("Danh sách người dùng từ Identity vượt giới hạn số trang");
  }
}

/** Email lookups via Identity, cached briefly so one URGENT burst costs one call per user. */
export class IdentityEmailDirectory implements EmailDirectory {
  private readonly cache = new Map<string, { value: EmailLookup; expiresAt: number }>();

  constructor(
    private readonly client: Pick<IdentityDirectoryClient, "contact">,
    private readonly ttlMs: number,
    private readonly clock: () => number = Date.now,
  ) {}

  async findEmail(userId: string): Promise<EmailLookup> {
    const now = this.clock();
    const hit = this.cache.get(userId);
    if (hit && hit.expiresAt > now) return hit.value;
    const contact = await this.client.contact(userId);
    const value: EmailLookup = !contact
      ? { skip: "USER_NOT_FOUND" }
      : !contact.email
        ? { skip: "NO_EMAIL_ADDRESS" }
        : !contact.isVerified
          ? { skip: "EMAIL_NOT_VERIFIED" }
          : { email: contact.email };
    if (this.cache.size >= CONTACT_CACHE_MAX) this.cache.clear();
    this.cache.set(userId, { value, expiresAt: now + this.ttlMs });
    return value;
  }
}

/** Active super_admin accounts from Identity, cached for `ttlMs`; concurrent callers share one request. */
export class IdentitySuperAdminDirectory implements SuperAdminDirectory {
  private cached?: { userIds: string[]; expiresAt: number };
  private pending?: Promise<string[]>;

  constructor(
    private readonly client: Pick<IdentityDirectoryClient, "listUsers">,
    private readonly ttlMs: number,
    private readonly clock: () => number = Date.now,
  ) {}

  async listSuperAdminUserIds(): Promise<string[]> {
    if (this.cached && this.cached.expiresAt > this.clock()) return [...this.cached.userIds];
    this.pending ??= this.client
      .listUsers({ role: "super_admin", isActive: true })
      .then((users) => {
        const userIds = users.filter((u) => u.isActive && u.role === "super_admin").map((u) => u.userId);
        this.cached = { userIds, expiresAt: this.clock() + this.ttlMs };
        return userIds;
      })
      .finally(() => {
        this.pending = undefined;
      });
    return [...(await this.pending)];
  }
}

const AUDIENCE_ROLE: Record<TargetAudience, IdentityRole | undefined> = {
  ALL: undefined,
  MANAGERS: "center_manager",
  PLAYERS: "user",
};

/** Broadcast recipients: ALL = every active user, MANAGERS = center_manager, PLAYERS = user. */
export class IdentityAudienceDirectory implements AudienceDirectory {
  readonly configured = true;

  constructor(private readonly client: Pick<IdentityDirectoryClient, "listUsers">) {}

  async listUserIds(audience: TargetAudience): Promise<string[]> {
    const role = AUDIENCE_ROLE[audience];
    const users = await this.client.listUsers({ isActive: true, ...(role ? { role } : {}) });
    return [...new Set(users.filter((u) => u.isActive && (!role || u.role === role)).map((u) => u.userId))];
  }
}
