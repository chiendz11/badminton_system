import { Inject, Injectable, type OnApplicationBootstrap, type OnApplicationShutdown } from "@nestjs/common";
import { directorySyncIntervalMs } from "../common/config/environment";
import { Telemetry } from "../common/observability/telemetry";
import { ReindexCancelled, reindexDirectory, type ReindexResult } from "./reindex";
import { USER_DIRECTORY_SOURCE, type UserDirectorySource } from "./user-directory-source";
import { USER_DIRECTORY, type UserDirectory } from "./user-directory";

export type SyncTrigger = "startup_empty" | "interval";

export const DIRECTORY_SYNC_INTERVAL = Symbol("DIRECTORY_SYNC_INTERVAL");

/**
 * Background full sync of the user directory from Identity:
 * - at startup, once, when the index holds no document (fresh Meilisearch volume, new index name);
 * - then every DIRECTORY_SYNC_INTERVAL_MS (0 = off).
 * Runs never overlap, never block startup or requests, and any Identity/Meilisearch failure is logged
 * and counted (social_directory_sync_runs_total{outcome="failed"}) instead of crashing the service.
 */
@Injectable()
export class DirectorySyncService implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private running?: Promise<ReindexResult | undefined>;
  private stopped = false;

  constructor(
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
    @Inject(USER_DIRECTORY_SOURCE) private readonly source: UserDirectorySource | null,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(DIRECTORY_SYNC_INTERVAL) private readonly intervalMs: number,
  ) {}

  onApplicationBootstrap() {
    const log = this.telemetry.logger;
    if (!this.directory.enabled || !this.source) {
      log.info(
        { reason: !this.directory.enabled ? "no MEILI_URL" : "no IDENTITY_INTERNAL_URL or M2M credentials" },
        "directory.sync.disabled",
      );
      return;
    }
    if (this.intervalMs > 0) {
      this.timer = setInterval(() => void this.run("interval"), this.intervalMs);
      this.timer.unref();
    }
    log.info({ intervalMs: this.intervalMs }, "directory.sync.scheduled");
    void this.syncIfEmpty();
  }

  /** Stops scheduling, asks a running sync to stop after its current page, and waits for it. */
  async onApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.whenIdle();
  }

  /** Resolves once no sync is running (immediately if none is). */
  async whenIdle(): Promise<void> {
    await this.running;
  }

  /** Startup check: a fresh index is filled from Identity instead of waiting for users to open the web. */
  async syncIfEmpty(): Promise<ReindexResult | undefined> {
    let count: number;
    try {
      count = await this.directory.countDocuments();
    } catch (err) {
      this.telemetry.logger.warn({ err }, "directory.sync.count_failed");
      this.telemetry.metrics.directorySyncRuns.inc({ trigger: "startup_empty", outcome: "failed" });
      return undefined;
    }
    if (count > 0) return undefined;
    return this.run("startup_empty");
  }

  /** One full sync; a call while another is in flight joins it. Never rejects. */
  run(trigger: SyncTrigger): Promise<ReindexResult | undefined> {
    if (!this.source || this.stopped) return Promise.resolve(undefined);
    this.running ??= this.execute(this.source, trigger).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async execute(source: UserDirectorySource, trigger: SyncTrigger): Promise<ReindexResult | undefined> {
    const { logger, metrics } = this.telemetry;
    const stopTimer = metrics.directorySyncDuration.startTimer();
    logger.info({ trigger }, "directory.sync.started");
    try {
      const result = await reindexDirectory(this.directory, source, { cancelled: () => this.stopped });
      stopTimer();
      metrics.directorySyncRuns.inc({ trigger, outcome: "succeeded" });
      metrics.directorySyncLastSuccess.set(Date.now() / 1000);
      for (const outcome of [
        "created",
        "updated",
        "unchanged",
        "skipped_newer",
        "skipped_inactive",
        "skipped_no_name",
        "invalid_id",
      ] as const)
        if (result[outcome]) metrics.directorySyncUsers.inc({ outcome }, result[outcome]);
      if (result.deactivatedMissing)
        metrics.directorySyncUsers.inc({ outcome: "deactivated_missing" }, result.deactivatedMissing);
      logger.info({ trigger, ...result }, "directory.sync.completed");
      return result;
    } catch (err) {
      stopTimer();
      if (err instanceof ReindexCancelled) {
        metrics.directorySyncRuns.inc({ trigger, outcome: "cancelled" });
        logger.info({ trigger }, "directory.sync.cancelled");
      } else {
        metrics.directorySyncRuns.inc({ trigger, outcome: "failed" });
        logger.warn({ err, trigger }, "directory.sync.failed");
      }
      return undefined;
    }
  }
}

/** Nest value for DIRECTORY_SYNC_INTERVAL; validateEnvironment has already rejected invalid values. */
export const directorySyncInterval = (env: NodeJS.ProcessEnv = process.env) => directorySyncIntervalMs(env) ?? 0;
