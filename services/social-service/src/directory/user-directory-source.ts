import {
  configuredM2m,
  createM2mTokenClient,
  M2M_AUDIENCES,
  M2M_SCOPES,
  ROLES,
  type M2mCredentials,
  type Role,
} from "@badminton/auth-contracts";

/** One user as Identity lists it for services (no email, no phone, no version). */
export interface DirectorySourceUser {
  userId: string;
  /** Identity may hold no display name; the directory then keeps whatever name it already has. */
  displayName: string | null;
  role: Role;
  isActive: boolean;
}

export interface DirectorySourcePage {
  items: DirectorySourceUser[];
  /** Social clock taken just before the page was requested: the snapshot is at least this fresh. */
  fetchedAt: Date;
}

/** Where a full rebuild of the user directory reads users from. */
export interface UserDirectorySource {
  /** Every user page by page, in a single pass; throws instead of looping on a repeated cursor. */
  pages(): AsyncIterable<DirectorySourcePage>;
}

/** Identity could not be read or answered something that cannot be trusted; the sync run is abandoned. */
export class DirectorySourceError extends Error {
  constructor(reason: string) {
    super("identity user listing unavailable: " + reason);
    this.name = "DirectorySourceError";
  }
}

export const USER_DIRECTORY_SOURCE = Symbol("USER_DIRECTORY_SOURCE");

export const IDENTITY_DIRECTORY_SCOPE = M2M_SCOPES.identityUsersDirectoryRead;
/** Identity's maximum page size. */
const PAGE_SIZE = 500;
/** 500 × 2000 = 1M users; beyond that something is wrong with the cursor, not with the user count. */
const MAX_PAGES = 2000;

function parsePage(body: unknown): { items: DirectorySourceUser[]; nextCursor: string | null } {
  const page = body as { items?: unknown; nextCursor?: unknown } | null;
  if (!page || typeof page !== "object" || !Array.isArray(page.items))
    throw new DirectorySourceError("unexpected page shape");
  if (page.nextCursor !== null && (typeof page.nextCursor !== "string" || !page.nextCursor))
    throw new DirectorySourceError("unexpected nextCursor");
  const items = page.items.map((raw) => {
    const item = raw as Record<string, unknown> | null;
    if (
      !item ||
      typeof item.userId !== "string" ||
      !item.userId ||
      typeof item.isActive !== "boolean" ||
      !ROLES.includes(item.role as Role) ||
      (item.displayName !== null && typeof item.displayName !== "string")
    )
      throw new DirectorySourceError("unexpected user entry");
    return {
      userId: item.userId,
      displayName: item.displayName as string | null,
      role: item.role as Role,
      isActive: item.isActive,
    };
  });
  return { items, nextCursor: page.nextCursor };
}

/**
 * Reads `GET /internal/identity/users` (contracts/identity/openapi.json, InternalUserDirectoryPage)
 * with an M2M token for audience badminton-identity-api, scope identity:users:directory-read.
 */
export class IdentityUserDirectorySource implements UserDirectorySource {
  private token: () => Promise<string>;
  private readonly origin: string;

  constructor(
    origin: string,
    private readonly credentials: M2mCredentials,
    private readonly transport: typeof fetch = fetch,
    private readonly options: { pageSize?: number; maxPages?: number; timeoutMs?: number; clock?: () => number } = {},
  ) {
    this.origin = origin.replace(/\/+$/, "");
    this.token = this.newTokenSource();
  }

  private newTokenSource() {
    return createM2mTokenClient(this.credentials, M2M_AUDIENCES.identity, IDENTITY_DIRECTORY_SCOPE, this.transport);
  }

  /** One page; `cursor` undefined starts from the first user (ordered by userId). */
  async listUsers(cursor?: string): Promise<{ items: DirectorySourceUser[]; nextCursor: string | null }> {
    const url = new URL(this.origin + "/internal/identity/users");
    url.searchParams.set("limit", String(this.options.pageSize ?? PAGE_SIZE));
    if (cursor) url.searchParams.set("cursor", cursor);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let response: Response;
      try {
        const token = await this.token();
        response = await this.transport(url.href, {
          headers: { Authorization: "Bearer " + token, Accept: "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(this.options.timeoutMs ?? 10_000),
        });
      } catch (error) {
        throw new DirectorySourceError((error as Error).message);
      }
      if (response.status === 401 && attempt === 0) {
        // The cached service token may have been revoked or rotated: start a fresh token source once.
        await response.body?.cancel();
        this.token = this.newTokenSource();
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new DirectorySourceError("status " + response.status);
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new DirectorySourceError("invalid JSON");
      }
      return parsePage(body);
    }
    throw new DirectorySourceError("unauthorized");
  }

  async *pages(): AsyncIterable<DirectorySourcePage> {
    const clock = this.options.clock ?? Date.now;
    const maxPages = this.options.maxPages ?? MAX_PAGES;
    const seen = new Set<string>();
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const fetchedAt = new Date(clock());
      const { items, nextCursor } = await this.listUsers(cursor);
      yield { items, fetchedAt };
      if (nextCursor === null) return;
      if (seen.has(nextCursor)) throw new DirectorySourceError("cursor repeated");
      seen.add(nextCursor);
      cursor = nextCursor;
    }
    throw new DirectorySourceError(`more than ${maxPages} pages`);
  }
}

/** Identity listing when IDENTITY_INTERNAL_URL and the M2M credentials are configured; otherwise none. */
export function createUserDirectorySource(
  env: NodeJS.ProcessEnv = process.env,
  transport: typeof fetch = fetch,
): UserDirectorySource | undefined {
  const credentials = configuredM2m(env);
  if (!env.IDENTITY_INTERNAL_URL || !credentials) return undefined;
  return new IdentityUserDirectorySource(env.IDENTITY_INTERNAL_URL, credentials, transport);
}
