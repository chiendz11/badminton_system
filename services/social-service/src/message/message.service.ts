import { Inject, Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { randomUUID } from "node:crypto";
import { Errors } from "../common/http/app-error";
import { afterCursor, decodeCursor, page } from "../common/http/cursor";
import { Telemetry } from "../common/observability/telemetry";
import { ConversationService } from "../conversation/conversation.service";
import { SOCIAL_EVENT_TYPES } from "../events/envelope";
import { OutboxService } from "../events/outbox.service";
import { REALTIME, type RealtimeNotifier } from "../gateway/realtime";
import { toMessageView, type MessageView } from "./message.view";
import { isDuplicateKey, MODELS, type ConversationDoc, type MessageDoc, type ReadCursorDoc } from "../persistence/schemas";

@Injectable()
export class MessageService {
  constructor(
    @InjectModel(MODELS.Message) private readonly messages: Model<MessageDoc>,
    @InjectModel(MODELS.ReadCursor) private readonly cursors: Model<ReadCursorDoc>,
    @Inject(ConversationService) private readonly conversations: ConversationService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(REALTIME) private readonly realtime: RealtimeNotifier,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  /** Newest first; nextCursor walks back in history. */
  async list(actorUserId: string, conversationId: string, cursor?: string, limit = 20) {
    await this.conversations.requireMember(actorUserId, conversationId);
    const position = decodeCursor(cursor);
    const rows = await this.messages
      .find({ $and: [{ conversationId }, afterCursor("createdAt", position)] })
      .sort({ createdAt: -1, id: -1 })
      .limit(limit + 1)
      .lean<MessageDoc[]>();
    const result = page(rows, limit, (row) => ({ at: row.createdAt, id: row.id }));
    return { items: result.items.map(toMessageView), nextCursor: result.nextCursor };
  }

  /**
   * Sender comes from the verified token only. The message is persisted before any ack or fan-out.
   * Replaying the same clientMessageId with the same content returns the stored message.
   */
  async send(
    actorUserId: string,
    conversationId: string,
    input: { clientMessageId: string; content: string },
    correlationId: string,
  ): Promise<{ message: MessageView; created: boolean }> {
    const conversation = await this.conversations.requireMember(actorUserId, conversationId);
    const identity = { conversationId, senderUserId: actorUserId, clientMessageId: input.clientMessageId };
    const previous = await this.messages.findOne(identity).lean<MessageDoc>();
    if (previous) return this.replay(previous, input.content, conversation, correlationId);

    await this.conversations.ensureWritable(conversation);
    let saved: MessageDoc;
    try {
      saved = (
        await this.messages.create({ ...identity, id: randomUUID(), content: input.content, createdAt: new Date() })
      ).toObject();
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const raced = await this.messages.findOne(identity).lean<MessageDoc>();
      if (!raced) throw error;
      return this.replay(raced, input.content, conversation, correlationId);
    }
    await this.recordCreated(saved, conversation, correlationId);
    await this.conversations.touch(conversationId, saved.createdAt);
    this.telemetry.metrics.messages.inc({ outcome: "created" });
    this.realtime.newMessage(saved, conversation.participants);
    return { message: toMessageView(saved), created: true };
  }

  private async replay(previous: MessageDoc, content: string, conversation: ConversationDoc, correlationId: string) {
    if (previous.content !== content) {
      this.telemetry.metrics.messages.inc({ outcome: "conflict" });
      throw Errors.messageConflict();
    }
    // Re-recording heals a crash between the message insert and the outbox insert.
    await this.recordCreated(previous, conversation, correlationId);
    this.telemetry.metrics.messages.inc({ outcome: "replayed" });
    return { message: toMessageView(previous), created: false };
  }

  private recordCreated(message: MessageDoc, conversation: ConversationDoc, correlationId: string) {
    return this.outbox.record({
      dedupeKey: `message-created:${message.id}`,
      type: SOCIAL_EVENT_TYPES.messageCreated,
      aggregateId: conversation.id,
      correlationId,
      payload: {
        conversationId: conversation.id,
        messageId: message.id,
        senderUserId: message.senderUserId,
        recipientUserIds: conversation.participants.filter((id) => id !== message.senderUserId),
      },
    });
  }

  /** Forward-only read cursor; a messageId from another room is rejected. Returns true if it advanced. */
  async markRead(actorUserId: string, conversationId: string, messageId: string): Promise<boolean> {
    const conversation = await this.conversations.requireMember(actorUserId, conversationId);
    const message = await this.messages.findOne({ id: messageId, conversationId }).lean<MessageDoc>();
    if (!message) throw Errors.messageNotFound();
    const now = new Date();
    const newer = {
      $or: [
        { lastReadAt: { $lt: message.createdAt } },
        { lastReadAt: message.createdAt, lastReadMessageId: { $lt: message.id } },
      ],
    };
    const set = { lastReadMessageId: message.id, lastReadAt: message.createdAt, updatedAt: now };
    let advanced = false;
    const existing = await this.cursors.exists({ conversationId, userId: actorUserId });
    if (!existing) {
      try {
        await this.cursors.create({ conversationId, userId: actorUserId, ...set });
        advanced = true;
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
      }
    }
    if (!advanced) {
      const result = await this.cursors.updateOne({ conversationId, userId: actorUserId, ...newer }, { $set: set });
      advanced = result.modifiedCount === 1;
    }
    if (advanced) this.realtime.readReceipt(conversationId, conversation.participants, actorUserId, message.id);
    return advanced;
  }
}
