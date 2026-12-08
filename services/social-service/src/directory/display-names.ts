import { Inject, Injectable } from "@nestjs/common";
import { positiveInt } from "../common/config/environment";
import { Telemetry } from "../common/observability/telemetry";
import { USER_DIRECTORY, type UserDirectory } from "./user-directory";

/** userId → displayName, or null when the directory has no name or could not be asked. */
export type DisplayNames = ReadonlyMap<string, string | null>;

export const nameOf = (names: DisplayNames | undefined, userId: string): string | null => names?.get(userId) ?? null;

/**
 * Labels for friendships and conversations, read from the Meilisearch directory in one batch per
 * response. Best effort: a slow or failing directory yields null names, never a failed request.
 */
@Injectable()
export class DisplayNameService {
  private readonly timeoutMs = positiveInt(process.env.DISPLAY_NAME_TIMEOUT_MS, 1000, 50);

  constructor(
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  async lookup(userIds: Iterable<string>): Promise<DisplayNames> {
    const ids = [...new Set(userIds)];
    const result = new Map<string, string | null>(ids.map((id) => [id, null]));
    if (!ids.length || !this.directory.enabled) return result;
    let timer: NodeJS.Timeout | undefined;
    try {
      const found = await Promise.race([
        this.directory.displayNames(ids),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("display name lookup timed out")), this.timeoutMs);
          timer.unref();
        }),
      ]);
      for (const [id, name] of found) if (result.has(id)) result.set(id, name);
    } catch (error) {
      this.telemetry.logger.warn({ err: error, count: ids.length }, "directory.display_names_unavailable");
    } finally {
      clearTimeout(timer);
    }
    return result;
  }
}
