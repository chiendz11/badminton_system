import { Inject, Injectable } from "@nestjs/common";
import { NOTIFICATION_CONFIG, type NotificationConfig } from "../config";
import { Telemetry } from "../common/telemetry";
import { EVENT_TYPES } from "../events/domain-event";
import { NotificationRepository } from "../notification/notification.repository";
import { EventProcessor, PermanentEventError } from "./event-processor.service";

export type AckDecision = "ack" | "dead-letter";

/**
 * Retry policy around EventProcessor. Never throws: every message ends in ACK
 * (persisted or duplicate) or a dead-letter decision. Errors here never reach
 * the producing service, which already committed its own transaction.
 */
@Injectable()
export class EventConsumer {
  private stopped = false;

  constructor(
    @Inject(EventProcessor) private readonly processor: EventProcessor,
    @Inject(NotificationRepository) private readonly repository: NotificationRepository,
    @Inject(NOTIFICATION_CONFIG) private readonly config: NotificationConfig,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  stop() {
    this.stopped = true;
  }

  async handle(content: Buffer): Promise<AckDecision> {
    const { maxAttempts, retryBaseMs } = this.config.rabbit;
    const metrics = this.telemetry.metrics;
    for (let attempt = 1; ; attempt++) {
      try {
        const outcome = await this.processor.process(content);
        metrics.eventsConsumed.inc({ type: outcome.event.type, outcome: outcome.status });
        return "ack";
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (error instanceof PermanentEventError) {
          metrics.deadLettered.inc({ reason: error.reason });
          metrics.eventsConsumed.inc({ type: label(error.eventType), outcome: "dead_lettered" });
          this.telemetry.logger.warn(
            { eventId: error.eventId, type: error.eventType, reason: error.reason },
            "notification.event.dead_lettered",
          );
          await this.record(error.eventId, error.eventType, attempt, "DEAD_LETTERED", message);
          return "dead-letter";
        }
        const known = safeIdentity(content);
        const exhausted = attempt >= maxAttempts || this.stopped;
        await this.record(known.id, known.type, attempt, exhausted ? "DEAD_LETTERED" : "RETRY", message);
        if (exhausted) {
          metrics.deadLettered.inc({ reason: "retry_exhausted" });
          metrics.eventsConsumed.inc({ type: label(known.type), outcome: "dead_lettered" });
          this.telemetry.logger.error(
            { eventId: known.id, type: known.type, attempt, err: message },
            "notification.event.retry_exhausted",
          );
          return "dead-letter";
        }
        metrics.eventRetries.inc({ type: label(known.type) });
        await sleep(retryBaseMs * 2 ** (attempt - 1));
      }
    }
  }

  private async record(
    eventId: string | undefined,
    eventType: string | undefined,
    attempt: number,
    outcome: "RETRY" | "DEAD_LETTERED",
    error: string,
  ) {
    try {
      await this.repository.recordAttempt({
        channel: "INBOX",
        eventId: eventId ?? null,
        eventType: eventType ?? null,
        notificationId: null,
        attempt,
        outcome,
        error,
      });
    } catch {
      // Attempt history is best effort; the database may be the failing dependency.
    }
  }
}

/** Metric labels only take known types so a hostile producer cannot explode cardinality. */
function label(type: string | undefined) {
  return type && EVENT_TYPES.includes(type) ? type : "unknown";
}

function safeIdentity(content: Buffer): { id?: string; type?: string } {
  try {
    const value = JSON.parse(content.toString("utf8"));
    return {
      id: typeof value?.id === "string" ? value.id.slice(0, 128) : undefined,
      type: typeof value?.type === "string" ? value.type.slice(0, 128) : undefined,
    };
  } catch {
    return {};
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
