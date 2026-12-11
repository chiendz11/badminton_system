import { Schema } from "mongoose";

/**
 * Collections owned by social-service. Documents use UUID `id` fields as the public identifier;
 * Mongo `_id` never leaves the service.
 */

export const FRIENDSHIP_STATUSES = ["PENDING", "ACCEPTED", "REJECTED", "BLOCKED"] as const;
export type FriendshipStatus = (typeof FRIENDSHIP_STATUSES)[number];

export interface FriendshipDoc {
  id: string;
  requesterUserId: string;
  targetUserId: string;
  /** JSON of the two user ids sorted; unique so a pair has at most one relationship. */
  pairKey: string;
  status: FriendshipStatus;
  createdAt: Date;
  updatedAt: Date;
}

export const FriendshipSchema = new Schema<FriendshipDoc>(
  {
    id: { type: String, required: true, unique: true },
    requesterUserId: { type: String, required: true },
    targetUserId: { type: String, required: true },
    pairKey: { type: String, required: true, unique: true },
    status: { type: String, required: true, enum: FRIENDSHIP_STATUSES },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: "friendships", versionKey: false },
);
FriendshipSchema.index({ requesterUserId: 1, createdAt: -1, id: -1 });
FriendshipSchema.index({ targetUserId: 1, createdAt: -1, id: -1 });

export const CONVERSATION_TYPES = ["PRIVATE", "PASS_BOOKING", "SOCIAL_SESSION"] as const;
export type ConversationType = (typeof CONVERSATION_TYPES)[number];
export const PASS_POST_STATUSES = ["ACTIVE", "SOLD", "CANCELLED", "EXPIRED"] as const;
export type PassPostStatus = (typeof PASS_POST_STATUSES)[number];

export interface ConversationDoc {
  id: string;
  type: ConversationType;
  /** postId for PASS_BOOKING, sessionId for SOCIAL_SESSION, null for PRIVATE. */
  contextId: string | null;
  title?: string | null;
  participants: string[];
  pairKey: string;
  sellerUserId: string | null;
  buyerUserId: string | null;
  writeAllowed: boolean;
  postStatus: PassPostStatus | null;
  postStatusCheckedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export const ConversationSchema = new Schema<ConversationDoc>(
  {
    id: { type: String, required: true, unique: true },
    type: { type: String, required: true, enum: CONVERSATION_TYPES },
    contextId: { type: String, default: null },
    title: { type: String, default: null },
    participants: { type: [String], required: true },
    pairKey: { type: String, required: true },
    sellerUserId: { type: String, default: null },
    buyerUserId: { type: String, default: null },
    writeAllowed: { type: Boolean, required: true },
    postStatus: { type: String, enum: [...PASS_POST_STATUSES, null], default: null },
    postStatusCheckedAt: { type: Date, default: null },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: "conversations", versionKey: false },
);
ConversationSchema.index({ type: 1, contextId: 1, pairKey: 1 }, { unique: true });
ConversationSchema.index({ participants: 1, updatedAt: -1, id: -1 });

export interface MessageDoc {
  id: string;
  conversationId: string;
  senderUserId: string;
  clientMessageId: string;
  content: string;
  createdAt: Date;
}

export const MessageSchema = new Schema<MessageDoc>(
  {
    id: { type: String, required: true, unique: true },
    conversationId: { type: String, required: true },
    senderUserId: { type: String, required: true },
    clientMessageId: { type: String, required: true },
    content: { type: String, required: true },
    createdAt: { type: Date, required: true },
  },
  { collection: "messages", versionKey: false },
);
MessageSchema.index({ conversationId: 1, senderUserId: 1, clientMessageId: 1 }, { unique: true });
MessageSchema.index({ conversationId: 1, createdAt: -1, id: -1 });

export interface ReadCursorDoc {
  conversationId: string;
  userId: string;
  lastReadMessageId: string;
  lastReadAt: Date;
  updatedAt: Date;
}

export const ReadCursorSchema = new Schema<ReadCursorDoc>(
  {
    conversationId: { type: String, required: true },
    userId: { type: String, required: true },
    lastReadMessageId: { type: String, required: true },
    lastReadAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { collection: "read_cursors", versionKey: false },
);
ReadCursorSchema.index({ conversationId: 1, userId: 1 }, { unique: true });

export interface OutboxDoc {
  id: string;
  /** Stable business key (e.g. message-created:<messageId>) so a retried write never duplicates the event. */
  dedupeKey: string;
  type: string;
  aggregateId: string;
  correlationId: string;
  payload: Record<string, unknown>;
  createdAt: Date;
  publishedAt: Date | null;
  attempts: number;
}

export const OutboxSchema = new Schema<OutboxDoc>(
  {
    id: { type: String, required: true, unique: true },
    dedupeKey: { type: String, required: true, unique: true },
    type: { type: String, required: true },
    aggregateId: { type: String, required: true },
    correlationId: { type: String, required: true },
    payload: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: Date, required: true },
    publishedAt: { type: Date, default: null },
    attempts: { type: Number, required: true, default: 0 },
  },
  { collection: "outbox_events", versionKey: false, minimize: false },
);
OutboxSchema.index({ publishedAt: 1, attempts: 1, createdAt: 1 });

export interface InboxDoc {
  consumer: string;
  eventId: string;
  type: string;
  processedAt: Date;
}

export const InboxSchema = new Schema<InboxDoc>(
  {
    consumer: { type: String, required: true },
    eventId: { type: String, required: true },
    type: { type: String, required: true },
    processedAt: { type: Date, required: true },
  },
  { collection: "inbox_events", versionKey: false },
);
InboxSchema.index({ consumer: 1, eventId: 1 }, { unique: true });

export interface IdempotencyDoc {
  actorUserId: string;
  operation: string;
  key: string;
  requestHash: string;
  state: "PENDING" | "DONE";
  responseStatus: number | null;
  responseBody: unknown;
  createdAt: Date;
}

export const IdempotencySchema = new Schema<IdempotencyDoc>(
  {
    actorUserId: { type: String, required: true },
    operation: { type: String, required: true },
    key: { type: String, required: true },
    requestHash: { type: String, required: true },
    state: { type: String, required: true, enum: ["PENDING", "DONE"] },
    responseStatus: { type: Number, default: null },
    responseBody: { type: Schema.Types.Mixed, default: null },
    createdAt: { type: Date, required: true },
  },
  { collection: "idempotency_records", versionKey: false },
);
IdempotencySchema.index({ actorUserId: 1, operation: 1, key: 1 }, { unique: true });

export const MODELS = {
  Friendship: "Friendship",
  Conversation: "Conversation",
  Message: "Message",
  ReadCursor: "ReadCursor",
  Outbox: "OutboxEvent",
  Inbox: "InboxEvent",
  Idempotency: "IdempotencyRecord",
} as const;

export function isDuplicateKey(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === 11000;
}

export function pairKey(a: string, b: string): string {
  return JSON.stringify([a, b].sort());
}
