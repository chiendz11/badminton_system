import type { Role } from "@badminton/auth-contracts";
import type { SnapshotStats } from "./directory-snapshot";
import type { DirectorySourceUser } from "./user-directory-source";

/**
 * Search index of people a user can find to send a friend request. Holds only what is needed to
 * show a result: no email, no phone. Fed from three places: a full sync from Identity's internal user
 * listing (directory:reindex and the background sync, see DirectorySyncService), the caller's own
 * verified JWT (PUT /directory/me) and identity.user-updated.v1 (isActive/role).
 */
export const USER_DIRECTORY = Symbol("USER_DIRECTORY");

export interface DirectoryDocument {
  id: string;
  displayName?: string;
  role: Role;
  isActive: boolean;
  /** Last identity.user-updated.v1 version applied; events with a lower or equal version are ignored. */
  identityVersion?: number;
  updatedAt: string;
}

export interface DirectoryHit {
  userId: string;
  displayName: string;
}

export interface UserDirectory {
  /** Creates the index and applies settings; idempotent. */
  ensureIndex(): Promise<void>;
  /** Called with the caller's own claims. Never re-activates a user that Identity has locked. */
  upsertSelf(input: { userId: string; displayName: string; role: Role }): Promise<void>;
  /** Applies an Identity status change; out-of-order (older version) updates are ignored. */
  applyIdentityUpdate(input: { userId: string; role: Role; isActive: boolean; version: number }): Promise<void>;
  /**
   * Whether `userId` has a directory document with isActive=true (Identity knows the user and has not
   * locked it). Throws DirectoryUnavailableError when the backend cannot answer.
   */
  isActiveUser(userId: string): Promise<boolean>;
  /** Active users whose displayName matches `query`, excluding `excludeUserId`. */
  search(query: string, options: { excludeUserId: string; limit: number }): Promise<DirectoryHit[]>;
  /**
   * Applies one page of an Identity snapshot read at `fetchedAt`, in one batched write
   * (rules: planSnapshotWrite). Returns how each row was handled.
   */
  applySnapshot(users: DirectorySourceUser[], fetchedAt: Date): Promise<SnapshotStats>;
  /**
   * After a complete snapshot: sets isActive=false on every active document whose id Identity did not
   * list and that was last written before `before` (the start of the snapshot). Returns how many.
   */
  deactivateMissing(seen: ReadonlySet<string>, before: Date): Promise<number>;
  /** Number of documents in the index (0 for a fresh index). */
  countDocuments(): Promise<number>;
  /**
   * displayName of each id that has one, in one batched read (`id IN [...]`). Locked users keep their
   * name: it labels history. Ids without a document or a name are absent from the map.
   */
  displayNames(userIds: readonly string[]): Promise<Map<string, string>>;
  /** Whether a search backend is configured at all (MEILI_URL set). */
  readonly enabled: boolean;
}

/** Any failure talking to the search backend; surfaces as 503 DIRECTORY_UNAVAILABLE. */
export class DirectoryUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("User directory unavailable", { cause });
    this.name = "DirectoryUnavailableError";
  }
}

/** Meilisearch document ids allow [A-Za-z0-9_-] only; Identity user ids are UUIDs. */
export const DIRECTORY_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Used when MEILI_URL is not configured: search answers 503, events are acknowledged and skipped. */
export class DisabledUserDirectory implements UserDirectory {
  readonly enabled = false;
  async ensureIndex(): Promise<void> {}
  async upsertSelf(): Promise<void> {
    throw new DirectoryUnavailableError("MEILI_URL is not configured");
  }
  async applyIdentityUpdate(): Promise<void> {
    throw new DirectoryUnavailableError("MEILI_URL is not configured");
  }
  async isActiveUser(_userId: string): Promise<boolean> {
    throw new DirectoryUnavailableError("MEILI_URL is not configured");
  }
  async search(): Promise<DirectoryHit[]> {
    throw new DirectoryUnavailableError("MEILI_URL is not configured");
  }
  async applySnapshot(): Promise<SnapshotStats> {
    throw new DirectoryUnavailableError("MEILI_URL is not configured");
  }
  async deactivateMissing(): Promise<number> {
    throw new DirectoryUnavailableError("MEILI_URL is not configured");
  }
  async countDocuments(): Promise<number> {
    throw new DirectoryUnavailableError("MEILI_URL is not configured");
  }
  async displayNames(): Promise<Map<string, string>> {
    return new Map();
  }
}
