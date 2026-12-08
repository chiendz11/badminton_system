import { Schema } from "mongoose";

export const CHANNELS = ["IN_APP", "EMAIL"] as const;
export type Channel = (typeof CHANNELS)[number];
export type DeliveryStatus = "DELIVERED" | "PENDING" | "SENT" | "FAILED" | "SKIPPED";

export const NOTIFICATION_MODEL = "Notification";
export const INBOX_EVENT_MODEL = "InboxEvent";
export const DELIVERY_ATTEMPT_MODEL = "DeliveryAttempt";
export const BROADCAST_CAMPAIGN_MODEL = "BroadcastCampaign";
export const PASS_POST_PROJECTION_MODEL = "PassPostProjection";

export interface NotificationDoc {
  _id: string;
  eventId: string;
  type: string;
  recipientUserId: string;
  channel: Channel;
  title: string;
  message: string;
  priority: "NORMAL" | "HIGH" | "URGENT";
  deepLink?: { type: string; targetId: string; urlPath?: string } | null;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
  deliveryStatus: DeliveryStatus;
  deliveryAttempts: number;
  nextAttemptAt: Date | null;
  lastError: string | null;
  deliveredAt: Date | null;
  /**
   * Set when the recipient deletes an IN_APP notification. The row is kept (soft delete) so the
   * unique (eventId, recipientUserId, channel) key still blocks a redelivered event from recreating it.
   */
  deletedAt?: Date | null;
}

const deepLinkSchema = new Schema(
  { type: { type: String, required: true }, targetId: { type: String, required: true }, urlPath: String },
  { _id: false },
);

export const NotificationSchema = new Schema<NotificationDoc>(
  {
    _id: { type: String, required: true },
    eventId: { type: String, required: true },
    type: { type: String, required: true },
    recipientUserId: { type: String, required: true },
    channel: { type: String, enum: CHANNELS, required: true },
    title: { type: String, required: true, maxlength: 200 },
    message: { type: String, required: true, maxlength: 2000 },
    priority: { type: String, enum: ["NORMAL", "HIGH", "URGENT"], required: true },
    deepLink: { type: deepLinkSchema, default: null },
    isRead: { type: Boolean, default: false },
    readAt: { type: Date, default: null },
    createdAt: { type: Date, required: true },
    deliveryStatus: { type: String, required: true },
    deliveryAttempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: null },
    lastError: { type: String, default: null },
    deliveredAt: { type: Date, default: null },
    deletedAt: { type: Date, default: null },
  },
  { collection: "notifications", versionKey: false },
);
// Idempotency key required by the contract: one notification per event, recipient and channel.
NotificationSchema.index({ eventId: 1, recipientUserId: 1, channel: 1 }, { unique: true });
NotificationSchema.index({ recipientUserId: 1, channel: 1, createdAt: -1, _id: -1 });
NotificationSchema.index({ recipientUserId: 1, channel: 1, isRead: 1, priority: 1 });
NotificationSchema.index(
  { channel: 1, deliveryStatus: 1, nextAttemptAt: 1 },
  { partialFilterExpression: { channel: "EMAIL" } },
);

export interface InboxEventDoc {
  consumer: string;
  eventId: string;
  eventType: string;
  correlationId: string;
  recipientCount: number;
  processedAt: Date;
}
export const InboxEventSchema = new Schema<InboxEventDoc>(
  {
    consumer: { type: String, required: true },
    eventId: { type: String, required: true },
    eventType: { type: String, required: true },
    correlationId: { type: String, required: true },
    recipientCount: { type: Number, required: true },
    processedAt: { type: Date, required: true },
  },
  { collection: "inbox_events", versionKey: false },
);
InboxEventSchema.index({ consumer: 1, eventId: 1 }, { unique: true });

export interface DeliveryAttemptDoc {
  _id: string;
  channel: "INBOX" | "EMAIL";
  eventId: string | null;
  eventType: string | null;
  notificationId: string | null;
  attempt: number;
  outcome: "RETRY" | "DEAD_LETTERED" | "SENT" | "FAILED" | "SKIPPED";
  error: string | null;
  createdAt: Date;
}
export const DeliveryAttemptSchema = new Schema<DeliveryAttemptDoc>(
  {
    _id: { type: String, required: true },
    channel: { type: String, required: true },
    eventId: { type: String, default: null },
    eventType: { type: String, default: null },
    notificationId: { type: String, default: null },
    attempt: { type: Number, required: true },
    outcome: { type: String, required: true },
    error: { type: String, default: null },
    createdAt: { type: Date, required: true },
  },
  { collection: "delivery_attempts", versionKey: false },
);
DeliveryAttemptSchema.index({ eventId: 1, createdAt: 1 });
DeliveryAttemptSchema.index({ notificationId: 1, createdAt: 1 });

export interface BroadcastCampaignDoc {
  _id: string;
  kind: "BROADCAST" | "URGENT";
  actorUserId: string;
  idempotencyKey: string;
  requestHash: string;
  eventId: string;
  request: Record<string, unknown>;
  status: "PROCESSING" | "QUEUED" | "PUBLISH_FAILED" | "SENT" | "DELIVERED";
  recipientCount: number;
  response: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}
export const BroadcastCampaignSchema = new Schema<BroadcastCampaignDoc>(
  {
    _id: { type: String, required: true },
    kind: { type: String, enum: ["BROADCAST", "URGENT"], required: true },
    actorUserId: { type: String, required: true },
    idempotencyKey: { type: String, required: true },
    requestHash: { type: String, required: true },
    eventId: { type: String, required: true },
    request: { type: Schema.Types.Mixed, required: true },
    status: { type: String, required: true },
    recipientCount: { type: Number, default: 0 },
    response: { type: Schema.Types.Mixed, default: null },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: "broadcast_campaigns", versionKey: false, minimize: false },
);
BroadcastCampaignSchema.index({ kind: 1, actorUserId: 1, idempotencyKey: 1 }, { unique: true });

/** Seller of each pass post, learned from booking.pass-created.v1 because pass-closed omits it. */
export interface PassPostProjectionDoc {
  _id: string;
  sellerUserId: string;
  bookingId: string;
  updatedAt: Date;
}
export const PassPostProjectionSchema = new Schema<PassPostProjectionDoc>(
  {
    _id: { type: String, required: true },
    sellerUserId: { type: String, required: true },
    bookingId: { type: String, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: "pass_post_projections", versionKey: false },
);
