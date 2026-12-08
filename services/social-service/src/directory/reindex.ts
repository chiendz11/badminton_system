import "dotenv/config";
import { validateEnvironment } from "../common/config/environment";
import { createUserDirectory } from "./directory.factory";
import { emptySnapshotStats, type SnapshotStats } from "./directory-snapshot";
import { createUserDirectorySource, type UserDirectorySource } from "./user-directory-source";
import type { UserDirectory } from "./user-directory";

export interface ReindexResult extends SnapshotStats {
  settingsSynced: true;
  pages: number;
  /** Rows Identity returned (active and inactive). */
  fetched: number;
  /** Active documents Identity no longer lists, set to isActive=false. */
  deactivatedMissing: number;
  durationMs: number;
}

export class ReindexCancelled extends Error {
  constructor() {
    super("directory reindex cancelled");
    this.name = "ReindexCancelled";
  }
}

/**
 * Full sync of the directory from Identity: index settings, then every user page by page (one batched
 * upsert per page, rules in planSnapshotWrite), then active documents Identity did not list are
 * deactivated. The sweep only runs after the listing completed; a failure part-way leaves what was
 * already written (each page is correct on its own) and throws. Safe to run again at any time.
 */
export async function reindexDirectory(
  directory: UserDirectory,
  source: UserDirectorySource,
  options: { clock?: () => number; cancelled?: () => boolean } = {},
): Promise<ReindexResult> {
  const clock = options.clock ?? Date.now;
  const startedAt = clock();
  await directory.ensureIndex();
  const stats = emptySnapshotStats();
  const seen = new Set<string>();
  let pages = 0;
  let fetched = 0;
  for await (const page of source.pages()) {
    if (options.cancelled?.()) throw new ReindexCancelled();
    pages += 1;
    fetched += page.items.length;
    for (const user of page.items) seen.add(user.userId);
    const pageStats = await directory.applySnapshot(page.items, page.fetchedAt);
    for (const key of Object.keys(stats) as (keyof SnapshotStats)[]) stats[key] += pageStats[key];
  }
  if (options.cancelled?.()) throw new ReindexCancelled();
  const deactivatedMissing = await directory.deactivateMissing(seen, new Date(startedAt));
  return { settingsSynced: true, pages, fetched, ...stats, deactivatedMissing, durationMs: clock() - startedAt };
}

if (require.main === module) {
  const fail = (message: string, error?: unknown) => {
    process.stderr.write(
      JSON.stringify({ level: "fatal", message, ...(error ? { error: String(error) } : {}) }) + "\n",
    );
    process.exitCode = 1;
  };
  try {
    validateEnvironment({ MONGODB_URI: "unused-by-reindex", ...process.env });
    const directory = createUserDirectory();
    const source = createUserDirectorySource();
    if (!directory.enabled) fail("directory.reindex.no_meili_url");
    else if (!source) fail("directory.reindex.no_identity_source: set IDENTITY_INTERNAL_URL and M2M credentials");
    else
      reindexDirectory(directory, source)
        .then((result) => process.stdout.write(JSON.stringify({ message: "directory.reindex.done", ...result }) + "\n"))
        .catch((error) => fail("directory.reindex.failed", error));
  } catch (error) {
    fail("directory.reindex.invalid_environment", error);
  }
}
