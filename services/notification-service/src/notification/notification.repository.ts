import { createHash, randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import type { DomainEvent } from "../events/domain-event";
import type { NotificationDraft } from "./notification-mapper";
import {
  DELIVERY_ATTEMPT_MODEL,
  INBOX_EVENT_MODEL,
  NOTIFICATION_MODEL,
  PASS_POST_PROJECTION_MODEL,
  type Channel,
  type DeliveryAttemptDoc,
  type InboxEventDoc,
  type NotificationDoc,
  type PassPostProjectionDoc,
} from "./schemas";

export const CONSUMER_NAME = "notification-service";

/** Name-based UUID (RFC 4122 v5 layout) so the same key always maps to the same id. */
export function notificationId(eventId: string, recipientUserId: string, channel: Channel) {
  const hash = createHash("sha1").update(`${eventId}\u0000${recipientUserId}\u0000${channel}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isDuplicateKeyOnly(error: unknown) {
  const e = error as { code?: number; writeErrors?: Array<{ code?: number; err?: { code?: number } }> };
  if (e?.code === 11000 && !e.writeErrors) return true;
  return (
    Array.isArray(e?.writeErrors) &&
    e.writeErrors.length > 0 &&
    e.writeErrors.every((w) => (w.code ?? w.err?.code) === 11000)
  );
}

const BATCH = 500;

@Injectable()
export class NotificationRepository {
  constructor(
    @InjectModel(NOTIFICATION_MODEL) readonly notifications: Model<NotificationDoc>,
    @InjectModel(INBOX_EVENT_MODEL) readonly inbox: Model<InboxEventDoc>,
    @InjectModel(DELIVERY_ATTEMPT_MODEL) readonly attempts: Model<DeliveryAttemptDoc>,
    @InjectModel(PASS_POST_PROJECTION_MODEL) readonly passPosts: Model<PassPostProjectionDoc>,
  ) {}

  async isProcessed(eventId: string) {
    return (await this.inbox.exists({ consumer: CONSUMER_NAME, eventId })) !== null;
  }

  /**
   * Build one IN_APP document per draft, plus an EMAIL document for URGENT drafts
   * (D10). Email documents start PENDING and are sent by the email dispatcher.
   */
  buildDocuments(event: Pick<DomainEvent, "id" | "type">, drafts: NotificationDraft[], now: Date) {
    const docs: NotificationDoc[] = [];
    for (const draft of drafts) {
      const base = {
        eventId: event.id,
        type: event.type,
        recipientUserId: draft.recipientUserId,
        title: draft.title,
        message: draft.message,
        priority: draft.priority,
        deepLink: draft.deepLink ?? null,
        isRead: false,
        readAt: null,
        createdAt: now,
        deliveryAttempts: 0,
        lastError: null,
      };
      docs.push({
        ...base,
        _id: notificationId(event.id, draft.recipientUserId, "IN_APP"),
        channel: "IN_APP",
        deliveryStatus: "DELIVERED",
        nextAttemptAt: null,
        deliveredAt: now,
      });
      if (draft.priority === "URGENT")
        docs.push({
          ...base,
          _id: notificationId(event.id, draft.recipientUserId, "EMAIL"),
          channel: "EMAIL",
          deliveryStatus: "PENDING",
          nextAttemptAt: now,
          deliveredAt: null,
        });
    }
    return docs;
  }

  /** Inserts notifications; rows already present for the same key are left untouched. */
  async insertNotifications(docs: NotificationDoc[]) {
    return (await this.insertNew(docs)).length;
  }

  /**
   * Same as insertNotifications, but returns the documents this call actually inserted, so a
   * redelivered event (rows already there) does not push the same notification twice.
   */
  async insertNew(docs: NotificationDoc[]): Promise<NotificationDoc[]> {
    const inserted: NotificationDoc[] = [];
    for (let index = 0; index < docs.length; index += BATCH) {
      const batch = docs.slice(index, index + BATCH);
      try {
        await this.notifications.insertMany(batch, { ordered: false, rawResult: true });
        inserted.push(...batch);
      } catch (error) {
        if (!isDuplicateKeyOnly(error)) throw error;
        const writeErrors = (error as { writeErrors?: Array<{ index?: number }> }).writeErrors;
        // Without per-row errors we cannot tell which rows are new; push none rather than duplicates.
        if (!Array.isArray(writeErrors)) continue;
        const failed = new Set(writeErrors.map((w) => w.index));
        batch.forEach((doc, i) => {
          if (!failed.has(i)) inserted.push(doc);
        });
      }
    }
    return inserted;
  }

  async rememberPassPost(postId: string, sellerUserId: string, bookingId: string, now: Date) {
    await this.passPosts.updateOne(
      { _id: postId },
      { $set: { sellerUserId, bookingId, updatedAt: now } },
      { upsert: true },
    );
  }

  async passPostSeller(postId: string) {
    const row = await this.passPosts.findById(postId).lean();
    return row?.sellerUserId;
  }

  async markProcessed(event: DomainEvent, recipientCount: number, now: Date) {
    try {
      await this.inbox.updateOne(
        { consumer: CONSUMER_NAME, eventId: event.id },
        {
          $setOnInsert: {
            consumer: CONSUMER_NAME,
            eventId: event.id,
            eventType: event.type,
            correlationId: event.correlationId,
            recipientCount,
            processedAt: now,
          },
        },
        { upsert: true },
      );
    } catch (error) {
      if (!isDuplicateKeyOnly(error)) throw error;
    }
  }

  async recordAttempt(attempt: Omit<DeliveryAttemptDoc, "_id" | "createdAt">) {
    await this.attempts.create({
      _id: randomUUID(),
      createdAt: new Date(),
      ...attempt,
      error: attempt.error ? attempt.error.slice(0, 1000) : null,
    });
  }
}
