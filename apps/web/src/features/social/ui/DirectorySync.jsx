import { useContext, useEffect } from "react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { syncDirectoryEntry } from "../api/social.js";

const STORAGE_KEY = "badminton_directory_synced";

/** In-flight or finished syncs in this tab, so StrictMode/re-renders never call twice. */
const started = new Set();

function alreadySynced(marker) {
  if (started.has(marker)) return true;
  try {
    return sessionStorage.getItem(STORAGE_KEY) === marker;
  } catch {
    return false;
  }
}

/**
 * Makes the signed-in user findable in "Tìm bạn bè": one PUT /api/social/directory/me
 * per browser session and per (user, name). Social takes the name from the access
 * token, so a renamed user is re-indexed after the next login/refresh. Renders nothing.
 */
export default function DirectorySync() {
  const { user, loading } = useContext(SessionContext) || {};
  const userId = user?.userId;
  const name = user?.name || "";

  useEffect(() => {
    if (loading || !userId || !window.__BADMINTON_SESSION__?.accessToken) return;
    const marker = `${userId}\n${name}`;
    if (alreadySynced(marker)) return;
    started.add(marker);
    syncDirectoryEntry()
      .then(() => {
        try {
          sessionStorage.setItem(STORAGE_KEY, marker);
        } catch {
          // ignore: worst case the next page load indexes again (idempotent)
        }
      })
      .catch(() => {
        // Search being down must not disturb the session; try again on the next login/refresh.
        started.delete(marker);
      });
  }, [loading, userId, name]);

  return null;
}

export function resetDirectorySyncForTests() {
  started.clear();
}
