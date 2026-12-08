import type { Role } from "@badminton/auth-contracts";
import { MeiliSearch, MeiliSearchApiError, type EnqueuedTask, type Index } from "meilisearch";
import { emptySnapshotStats, planSnapshotWrite, type SnapshotStats, type SnapshotWrite } from "./directory-snapshot";
import type { DirectorySourceUser } from "./user-directory-source";
import {
  DIRECTORY_ID,
  DirectoryUnavailableError,
  type DirectoryDocument,
  type DirectoryHit,
  type UserDirectory,
} from "./user-directory";

export const DIRECTORY_SETTINGS = {
  searchableAttributes: ["displayName"],
  filterableAttributes: ["isActive", "id"],
  displayedAttributes: ["id", "displayName", "role", "isActive", "identityVersion", "updatedAt"],
} as const;

export interface MeiliDirectoryOptions {
  url: string;
  apiKey?: string;
  indexUid?: string;
  /** HTTP timeout per call and upper bound for waiting on an indexing task (ms). */
  timeoutMs?: number;
}

/**
 * Meilisearch adapter. Writes wait for the indexing task so a 204 means the change is searchable
 * and a failure becomes a 503 (HTTP) or a nack (events) instead of being lost.
 */
export class MeiliUserDirectory implements UserDirectory {
  readonly enabled = true;
  private readonly client: MeiliSearch;
  private readonly indexUid: string;
  private readonly timeoutMs: number;
  private ready?: Promise<void>;

  constructor(options: MeiliDirectoryOptions) {
    this.timeoutMs = options.timeoutMs ?? 3000;
    this.indexUid = options.indexUid || "users";
    this.client = new MeiliSearch({ host: options.url, apiKey: options.apiKey || undefined, timeout: this.timeoutMs });
  }

  private get index(): Index<DirectoryDocument> {
    return this.client.index<DirectoryDocument>(this.indexUid);
  }

  /** Bulk writes (one snapshot page, up to 500 documents) get a longer indexing allowance. */
  private async wait(task: EnqueuedTask, factor = 3) {
    const done = await this.client.waitForTask(task.taskUid, { timeOutMs: this.timeoutMs * factor, intervalMs: 25 });
    if (done.status !== "succeeded") throw new Error(`Meilisearch task ${done.uid} ${done.status}: ${done.error?.code}`);
    return done;
  }

  /** Creates the index (primary key id) and syncs settings once per process; retried after a failure. */
  ensureIndex(): Promise<void> {
    this.ready ??= (async () => {
      const created = await this.client.waitForTask(
        (await this.client.createIndex(this.indexUid, { primaryKey: "id" })).taskUid,
        { timeOutMs: this.timeoutMs * 3, intervalMs: 25 },
      );
      if (created.status !== "succeeded" && created.error?.code !== "index_already_exists")
        throw new Error(`Meilisearch createIndex ${created.status}: ${created.error?.code}`);
      await this.wait(
        await this.index.updateSettings({
          searchableAttributes: [...DIRECTORY_SETTINGS.searchableAttributes],
          filterableAttributes: [...DIRECTORY_SETTINGS.filterableAttributes],
          displayedAttributes: [...DIRECTORY_SETTINGS.displayedAttributes],
        }),
      );
    })().catch((error) => {
      this.ready = undefined;
      throw error;
    });
    return this.ready;
  }

  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      await this.ensureIndex();
      return await work();
    } catch (error) {
      throw error instanceof DirectoryUnavailableError ? error : new DirectoryUnavailableError(error);
    }
  }

  private async find(userId: string): Promise<DirectoryDocument | null> {
    try {
      return (await this.index.getDocument(userId)) as DirectoryDocument;
    } catch (error) {
      if (error instanceof MeiliSearchApiError && error.cause?.code === "document_not_found") return null;
      throw error;
    }
  }

  async upsertSelf(input: { userId: string; displayName: string; role: Role }): Promise<void> {
    if (!DIRECTORY_ID.test(input.userId)) return;
    await this.guarded(async () => {
      const existing = await this.find(input.userId);
      const now = new Date().toISOString();
      // An existing document keeps isActive/role from Identity; a locked user cannot unlock itself.
      const document: Partial<DirectoryDocument> & { id: string } = existing
        ? { id: input.userId, displayName: input.displayName, updatedAt: now }
        : { id: input.userId, displayName: input.displayName, role: input.role, isActive: true, updatedAt: now };
      await this.wait(await this.index.updateDocuments([document], { primaryKey: "id" }));
    });
  }

  async applyIdentityUpdate(input: { userId: string; role: Role; isActive: boolean; version: number }): Promise<void> {
    if (!DIRECTORY_ID.test(input.userId)) return;
    await this.guarded(async () => {
      const existing = await this.find(input.userId);
      if (existing?.identityVersion !== undefined && existing.identityVersion >= input.version) return;
      await this.wait(
        await this.index.updateDocuments(
          [
            {
              id: input.userId,
              role: input.role,
              isActive: input.isActive,
              identityVersion: input.version,
              updatedAt: new Date().toISOString(),
            },
          ],
          { primaryKey: "id" },
        ),
      );
    });
  }

  async applySnapshot(users: DirectorySourceUser[], fetchedAt: Date): Promise<SnapshotStats> {
    return this.guarded(async () => {
      const stats = emptySnapshotStats();
      const ids = [...new Set(users.map((user) => user.userId).filter((id) => DIRECTORY_ID.test(id)))];
      const existing = new Map<string, DirectoryDocument>();
      if (ids.length) {
        // ids match [A-Za-z0-9_-] (DIRECTORY_ID), so quoting them cannot break out of the filter.
        const found = await this.index.getDocuments({
          filter: `id IN [${ids.map((id) => JSON.stringify(id)).join(",")}]`,
          fields: ["id", "displayName", "role", "isActive", "updatedAt"],
          limit: ids.length,
        });
        for (const doc of found.results) existing.set(doc.id, doc as DirectoryDocument);
      }
      const writes = new Map<string, SnapshotWrite>();
      for (const user of users) {
        const { outcome, write } = planSnapshotWrite(existing.get(user.userId), user, fetchedAt);
        stats[outcome] += 1;
        if (write) writes.set(write.id, write);
      }
      if (writes.size) await this.wait(await this.index.updateDocuments([...writes.values()], { primaryKey: "id" }), 20);
      return stats;
    });
  }

  async deactivateMissing(seen: ReadonlySet<string>, before: Date): Promise<number> {
    return this.guarded(async () => {
      const stale: { id: string; isActive: false; updatedAt: string }[] = [];
      const now = new Date().toISOString();
      const pageSize = 1000;
      // Collect first, write after: offsets stay stable while reading.
      for (let offset = 0; ; offset += pageSize) {
        const page = await this.index.getDocuments({
          filter: "isActive = true",
          fields: ["id", "updatedAt"],
          limit: pageSize,
          offset,
        });
        for (const doc of page.results) {
          const writtenAt = Date.parse(doc.updatedAt);
          if (!seen.has(doc.id) && (!Number.isFinite(writtenAt) || writtenAt < before.getTime()))
            stale.push({ id: doc.id, isActive: false, updatedAt: now });
        }
        if (page.results.length < pageSize) break;
      }
      for (let i = 0; i < stale.length; i += 500)
        await this.wait(await this.index.updateDocuments(stale.slice(i, i + 500), { primaryKey: "id" }), 20);
      return stale.length;
    });
  }

  async countDocuments(): Promise<number> {
    return this.guarded(async () => (await this.index.getDocuments({ fields: ["id"], limit: 1 })).total);
  }

  async displayNames(userIds: readonly string[]): Promise<Map<string, string>> {
    const ids = [...new Set(userIds.filter((id) => DIRECTORY_ID.test(id)))];
    if (!ids.length) return new Map();
    return this.guarded(async () => {
      // ids match [A-Za-z0-9_-] (DIRECTORY_ID), so quoting them cannot break out of the filter.
      const found = await this.index.getDocuments({
        filter: `id IN [${ids.map((id) => JSON.stringify(id)).join(",")}]`,
        fields: ["id", "displayName"],
        limit: ids.length,
      });
      const names = new Map<string, string>();
      for (const doc of found.results)
        if (typeof doc.displayName === "string" && doc.displayName.trim()) names.set(doc.id, doc.displayName);
      return names;
    });
  }

  async isActiveUser(userId: string): Promise<boolean> {
    if (!DIRECTORY_ID.test(userId)) return false;
    return this.guarded(async () => (await this.find(userId))?.isActive === true);
  }

  async search(query: string, options: { excludeUserId: string; limit: number }): Promise<DirectoryHit[]> {
    // Defence in depth behind UserSearchQueryDto: Meilisearch treats a query without any word as
    // "match everything", which would hand out the whole directory.
    if ((query.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 2) return [];
    return this.guarded(async () => {
      const result = await this.index.search(query, {
        filter: "isActive = true",
        limit: options.limit + 1,
        attributesToRetrieve: ["id", "displayName"],
      });
      return result.hits
        .filter((hit) => hit.id !== options.excludeUserId && typeof hit.displayName === "string")
        .slice(0, options.limit)
        .map((hit) => ({ userId: hit.id, displayName: hit.displayName! }));
    });
  }
}
