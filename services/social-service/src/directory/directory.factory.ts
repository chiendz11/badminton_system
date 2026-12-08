import { positiveInt } from "../common/config/environment";
import { MeiliUserDirectory } from "./meili-user-directory";
import { DisabledUserDirectory, type UserDirectory } from "./user-directory";

/** Meilisearch when MEILI_URL is set; otherwise search answers 503 and the rest of social runs. */
export function createUserDirectory(env: NodeJS.ProcessEnv = process.env): UserDirectory {
  if (!env.MEILI_URL) return new DisabledUserDirectory();
  return new MeiliUserDirectory({
    url: env.MEILI_URL,
    apiKey: env.MEILI_MASTER_KEY,
    indexUid: env.MEILI_USERS_INDEX || "users",
    timeoutMs: positiveInt(env.MEILI_TIMEOUT_MS, 3000, 100),
  });
}
