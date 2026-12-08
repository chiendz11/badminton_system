import { DIRECTORY_ID, type DirectoryDocument } from "./user-directory";
import type { DirectorySourceUser } from "./user-directory-source";

export type SnapshotOutcome =
  /** New active user with a name: document created. */
  | "created"
  /** displayName/role/isActive changed (including active → inactive). */
  | "updated"
  /** Already identical. */
  | "unchanged"
  /** The document was written (by PUT /directory/me or identity.user-updated.v1) after this page was read. */
  | "skipped_newer"
  /** Not in the index and inactive: nothing to hide, so nothing is created. */
  | "skipped_inactive"
  /** Not in the index and Identity has no display name: nothing anyone could search for. */
  | "skipped_no_name"
  /** userId is not a valid Meilisearch document id. */
  | "invalid_id";

export type SnapshotWrite = Pick<DirectoryDocument, "id" | "updatedAt"> &
  Partial<Pick<DirectoryDocument, "displayName" | "role" | "isActive">>;

/**
 * Decides what one Identity snapshot row does to the index. Rules:
 * - A document whose `updatedAt` is later than `fetchedAt` is left alone: the live paths
 *   (the user's own PUT /directory/me, identity.user-updated.v1) wrote it after Identity answered,
 *   so it is at least as fresh as this snapshot.
 * - Otherwise Identity wins for displayName, role and isActive. A null/blank Identity name never
 *   erases a name the index already has.
 * - `identityVersion` is never written here (the listing carries no version), so a partial update
 *   keeps the last event version and older redelivered events stay ignored.
 * - `updatedAt` becomes `fetchedAt` (the time the data is known to be true), not "now".
 */
export function planSnapshotWrite(
  existing: DirectoryDocument | undefined,
  user: DirectorySourceUser,
  fetchedAt: Date,
): { outcome: SnapshotOutcome; write?: SnapshotWrite } {
  if (!DIRECTORY_ID.test(user.userId)) return { outcome: "invalid_id" };
  const name = user.displayName?.trim() || undefined;
  const updatedAt = fetchedAt.toISOString();
  if (!existing) {
    if (!user.isActive) return { outcome: "skipped_inactive" };
    if (!name) return { outcome: "skipped_no_name" };
    return {
      outcome: "created",
      write: { id: user.userId, displayName: name, role: user.role, isActive: true, updatedAt },
    };
  }
  const existingAt = Date.parse(existing.updatedAt);
  if (Number.isFinite(existingAt) && existingAt > fetchedAt.getTime()) return { outcome: "skipped_newer" };
  const displayName = name ?? existing.displayName;
  if (displayName === existing.displayName && user.role === existing.role && user.isActive === existing.isActive)
    return { outcome: "unchanged" };
  return {
    outcome: "updated",
    write: {
      id: user.userId,
      ...(displayName !== undefined ? { displayName } : {}),
      role: user.role,
      isActive: user.isActive,
      updatedAt,
    },
  };
}

export type SnapshotStats = Record<SnapshotOutcome, number>;

export const emptySnapshotStats = (): SnapshotStats => ({
  created: 0,
  updated: 0,
  unchanged: 0,
  skipped_newer: 0,
  skipped_inactive: 0,
  skipped_no_name: 0,
  invalid_id: 0,
});
