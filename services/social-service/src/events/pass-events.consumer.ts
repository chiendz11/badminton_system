import { Inject, Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { Telemetry } from "../common/observability/telemetry";
import { ConversationService } from "../conversation/conversation.service";
import { isDuplicateKey, MODELS, type InboxDoc } from "../persistence/schemas";
import { parseBookingPassEvent } from "./envelope";
import type { ConsumedMessage } from "./event-bus";

export const CONSUMER_NAME = "social-service.pass-lock";

/**
 * Locks PASS_BOOKING rooms when Core reports the post SOLD (pass-transferred) or CANCELLED/EXPIRED
 * (pass-closed). Deduplicated through the inbox unique (consumer, eventId); the lock itself is
 * monotonic so a redelivery after a crash is harmless.
 */
@Injectable()
export class PassEventsConsumer {
  constructor(
    @InjectModel(MODELS.Inbox) private readonly inbox: Model<InboxDoc>,
    @Inject(ConversationService) private readonly conversations: ConversationService,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  /** Resolves = ack. Rejects only on transient failures (database), which the broker redelivers. */
  async handle(message: ConsumedMessage): Promise<"processed" | "duplicate" | "rejected"> {
    let raw: unknown;
    try {
      raw = JSON.parse(message.body.toString("utf8"));
    } catch {
      raw = undefined;
    }
    const event = parseBookingPassEvent(raw);
    if (!event) {
      this.telemetry.metrics.consumedEvents.inc({ type: "unknown", outcome: "rejected" });
      this.telemetry.logger.warn("pass_events.invalid_envelope");
      return "rejected";
    }
    if (await this.inbox.exists({ consumer: CONSUMER_NAME, eventId: event.id })) {
      this.telemetry.metrics.consumedEvents.inc({ type: event.type, outcome: "duplicate" });
      return "duplicate";
    }
    const locked = await this.conversations.lockPassConversations(event.postId, event.status);
    try {
      await this.inbox.create({ consumer: CONSUMER_NAME, eventId: event.id, type: event.type, processedAt: new Date() });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
    this.telemetry.metrics.consumedEvents.inc({ type: event.type, outcome: "processed" });
    this.telemetry.logger.info({ eventId: event.id, type: event.type, postId: event.postId, locked }, "pass_events.processed");
    return "processed";
  }
}
