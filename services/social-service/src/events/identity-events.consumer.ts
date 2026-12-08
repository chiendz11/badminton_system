import { Inject, Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { Telemetry } from "../common/observability/telemetry";
import { USER_DIRECTORY, type UserDirectory } from "../directory/user-directory";
import { isDuplicateKey, MODELS, type InboxDoc } from "../persistence/schemas";
import { parseIdentityUserUpdated } from "./envelope";
import type { ConsumedMessage } from "./event-bus";

export const DIRECTORY_CONSUMER_NAME = "social-service.user-directory";

/**
 * Keeps isActive/role of the user directory in step with Identity so a locked account disappears
 * from friend search. Deduplicated through the inbox unique (consumer, eventId); the directory also
 * ignores versions it has already applied, so a redelivery or an out-of-order event is harmless.
 */
@Injectable()
export class IdentityEventsConsumer {
  constructor(
    @InjectModel(MODELS.Inbox) private readonly inbox: Model<InboxDoc>,
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  /** Resolves = ack. Rejects on transient failures (Mongo, Meilisearch) so the broker redelivers. */
  async handle(message: ConsumedMessage): Promise<"processed" | "duplicate" | "rejected" | "skipped"> {
    let raw: unknown;
    try {
      raw = JSON.parse(message.body.toString("utf8"));
    } catch {
      raw = undefined;
    }
    const event = parseIdentityUserUpdated(raw);
    if (!event) {
      this.telemetry.metrics.consumedEvents.inc({ type: "unknown", outcome: "rejected" });
      this.telemetry.logger.warn("identity_events.invalid_envelope");
      return "rejected";
    }
    if (!this.directory.enabled) {
      this.telemetry.metrics.consumedEvents.inc({ type: event.type, outcome: "skipped" });
      return "skipped";
    }
    if (await this.inbox.exists({ consumer: DIRECTORY_CONSUMER_NAME, eventId: event.id })) {
      this.telemetry.metrics.consumedEvents.inc({ type: event.type, outcome: "duplicate" });
      return "duplicate";
    }
    await this.directory.applyIdentityUpdate({
      userId: event.userId,
      role: event.role,
      isActive: event.isActive,
      version: event.version,
    });
    try {
      await this.inbox.create({
        consumer: DIRECTORY_CONSUMER_NAME,
        eventId: event.id,
        type: event.type,
        processedAt: new Date(),
      });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
    this.telemetry.metrics.consumedEvents.inc({ type: event.type, outcome: "processed" });
    this.telemetry.logger.info(
      { eventId: event.id, userId: event.userId, isActive: event.isActive },
      "identity_events.processed",
    );
    return "processed";
  }
}
