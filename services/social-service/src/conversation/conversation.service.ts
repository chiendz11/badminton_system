import { Inject, Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { randomUUID } from "node:crypto";
import { BookingCoreUnavailable, PASS_POSTS_CLIENT, type PassPostsClient } from "../clients/booking-core.client";
import { positiveInt } from "../common/config/environment";
import { Errors } from "../common/http/app-error";
import { afterCursor, decodeCursor, page } from "../common/http/cursor";
import { Telemetry } from "../common/observability/telemetry";
import { DisplayNameService, nameOf, type DisplayNames } from "../directory/display-names";
import { FriendshipService } from "../friendship/friendship.service";
import { REALTIME, type RealtimeNotifier } from "../gateway/realtime";
import {
  isDuplicateKey,
  MODELS,
  pairKey,
  type ConversationDoc,
  type MessageDoc,
  type PassPostStatus,
  type ReadCursorDoc,
} from "../persistence/schemas";

/** Length of the lastMessage preview in conversation lists. */
export const PREVIEW_LENGTH = 120;

export interface LastMessageView {
  id: string;
  senderUserId: string;
  body: string;
  createdAt: string;
}

export interface ConversationView {
  id: string;
  type: ConversationDoc["type"];
  contextId?: string;
  title?: string;
  memberUserIds: string[];
  members: { userId: string; displayName: string | null }[];
  writeAllowed: boolean;
  unreadCount: number;
  lastMessage: LastMessageView | null;
  updatedAt: string;
}

export interface ConversationSummary {
  unreadCount: number;
  lastMessage: MessageDoc | null;
}

export function previewOf(content: string): string {
  const chars = [...content];
  return chars.length <= PREVIEW_LENGTH ? content : chars.slice(0, PREVIEW_LENGTH - 1).join("") + "…";
}

export function toConversationView(
  doc: ConversationDoc,
  extra: { names?: DisplayNames; summary?: ConversationSummary } = {},
): ConversationView {
  const last = extra.summary?.lastMessage ?? null;
  return {
    id: doc.id,
    type: doc.type,
    ...(doc.contextId ? { contextId: doc.contextId } : {}),
    ...(doc.title ? { title: doc.title } : {}),
    memberUserIds: [...doc.participants],
    members: doc.participants.map((userId) => ({ userId, displayName: nameOf(extra.names, userId) })),
    writeAllowed: doc.writeAllowed,
    unreadCount: extra.summary?.unreadCount ?? 0,
    lastMessage: last
      ? { id: last.id, senderUserId: last.senderUserId, body: previewOf(last.content), createdAt: last.createdAt.toISOString() }
      : null,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

@Injectable()
export class ConversationService {
  /** How long a PASS_BOOKING "ACTIVE" answer from Core is trusted before a send re-verifies it. */
  private readonly passStatusTtlMs = positiveInt(process.env.PASS_STATUS_TTL_MS, 60_000, 0);

  constructor(
    @InjectModel(MODELS.Conversation) private readonly conversations: Model<ConversationDoc>,
    @InjectModel(MODELS.Message) private readonly messages: Model<MessageDoc>,
    @InjectModel(MODELS.ReadCursor) private readonly cursors: Model<ReadCursorDoc>,
    @Inject(DisplayNameService) private readonly names: DisplayNameService,
    @Inject(FriendshipService) private readonly friendships: FriendshipService,
    @Inject(PASS_POSTS_CLIENT) private readonly passPosts: PassPostsClient,
    @Inject(REALTIME) private readonly realtime: RealtimeNotifier,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  async list(actorUserId: string, cursor?: string, limit = 20) {
    const position = decodeCursor(cursor);
    const rows = await this.conversations
      .find({ $and: [{ participants: actorUserId }, afterCursor("updatedAt", position)] })
      .sort({ updatedAt: -1, id: -1 })
      .limit(limit + 1)
      .lean<ConversationDoc[]>();
    const result = page(rows, limit, (row) => ({ at: row.updatedAt, id: row.id }));
    return { items: await this.present(actorUserId, result.items), nextCursor: result.nextCursor };
  }

  /** Views for the caller: member names (best effort), unread count and last message, batched. */
  async present(actorUserId: string, docs: ConversationDoc[]): Promise<ConversationView[]> {
    const [names, summaries] = await Promise.all([
      this.names.lookup(docs.flatMap((doc) => doc.participants)),
      this.summaries(actorUserId, docs.map((doc) => doc.id)),
    ]);
    return docs.map((doc) => toConversationView(doc, { names, summary: summaries.get(doc.id) }));
  }

  /** GET /conversations/unread-count: totals over every conversation the caller belongs to. */
  async unreadTotals(actorUserId: string): Promise<{ unreadCount: number; conversationsWithUnread: number }> {
    const rows = await this.conversations
      .find({ participants: actorUserId }, { id: 1, _id: 0 })
      .lean<Pick<ConversationDoc, "id">[]>();
    const counts = await this.unreadCounts(actorUserId, rows.map((row) => row.id));
    let unreadCount = 0;
    for (const count of counts.values()) unreadCount += count;
    return { unreadCount, conversationsWithUnread: counts.size };
  }

  private async summaries(actorUserId: string, conversationIds: string[]): Promise<Map<string, ConversationSummary>> {
    const result = new Map<string, ConversationSummary>();
    if (!conversationIds.length) return result;
    const [counts, latest] = await Promise.all([
      this.unreadCounts(actorUserId, conversationIds),
      // Uses {conversationId, createdAt:-1, id:-1}: one index walk per room, first doc wins.
      this.messages.aggregate<{ _id: string; message: MessageDoc }>([
        { $match: { conversationId: { $in: conversationIds } } },
        { $sort: { conversationId: 1, createdAt: -1, id: -1 } },
        { $group: { _id: "$conversationId", message: { $first: "$$ROOT" } } },
      ]),
    ]);
    const lastBy = new Map(latest.map((row) => [row._id, row.message]));
    for (const id of conversationIds)
      result.set(id, { unreadCount: counts.get(id) ?? 0, lastMessage: lastBy.get(id) ?? null });
    return result;
  }

  /**
   * Messages from other members after the caller's read cursor (same ordering as markRead:
   * createdAt, then id), one aggregate for all rooms. Rooms with nothing unread are absent.
   */
  async unreadCounts(actorUserId: string, conversationIds: string[]): Promise<Map<string, number>> {
    const counts = new Map<string, number>();
    if (!conversationIds.length) return counts;
    const cursors = await this.cursors
      .find({ userId: actorUserId, conversationId: { $in: conversationIds } })
      .lean<ReadCursorDoc[]>();
    const readBy = new Map(cursors.map((cursor) => [cursor.conversationId, cursor]));
    const unread = conversationIds.map((conversationId) => {
      const cursor = readBy.get(conversationId);
      if (!cursor) return { conversationId };
      return {
        conversationId,
        $or: [
          { createdAt: { $gt: cursor.lastReadAt } },
          { createdAt: cursor.lastReadAt, id: { $gt: cursor.lastReadMessageId } },
        ],
      };
    });
    const rows = await this.messages.aggregate<{ _id: string; count: number }>([
      { $match: { senderUserId: { $ne: actorUserId }, $or: unread } },
      { $group: { _id: "$conversationId", count: { $sum: 1 } } },
    ]);
    for (const row of rows) if (row.count > 0) counts.set(row._id, row.count);
    return counts;
  }

  async openPrivate(actorUserId: string, peerUserId: string): Promise<ConversationDoc> {
    if (actorUserId === peerUserId) throw Errors.selfConversation();
    if (!(await this.friendships.areFriends(actorUserId, peerUserId))) throw Errors.notFriends();
    const room = await this.insertOrGet({
      type: "PRIVATE",
      contextId: null,
      participants: [actorUserId, peerUserId].sort(),
      sellerUserId: null,
      buyerUserId: null,
      writeAllowed: true,
      postStatus: null,
      postStatusCheckedAt: null,
    });
    if (room.writeAllowed) return room;
    // Friends again but the room is still marked read-only (e.g. a crash after accept): reopen it.
    await this.friendships.setPrivateWritable(actorUserId, peerUserId, true);
    return { ...room, writeAllowed: true };
  }

  /**
   * Opens (or reopens) the 1-1 room between the caller (buyer) and the seller of a pass post.
   * The seller always comes from Core; an existing room is returned even after the post closed so
   * the buyer can still read history.
   */
  async openPassBooking(actorUserId: string, postId: string): Promise<ConversationDoc> {
    const existing = await this.conversations
      .findOne({ type: "PASS_BOOKING", contextId: postId, buyerUserId: actorUserId })
      .lean<ConversationDoc>();
    if (existing) return existing;
    let post;
    try {
      post = await this.passPosts.getPassPost(postId);
    } catch (error) {
      this.telemetry.logger.warn({ err: error, postId }, "booking_core.pass_post.unavailable");
      throw Errors.coreUnavailable();
    }
    if (!post) throw Errors.passPostNotFound();
    if (post.sellerUserId === actorUserId) throw Errors.selfConversation();
    if (post.status !== "ACTIVE") throw Errors.passPostNotActive();
    return this.insertOrGet({
      type: "PASS_BOOKING",
      contextId: postId,
      participants: [post.sellerUserId, actorUserId].sort(),
      sellerUserId: post.sellerUserId,
      buyerUserId: actorUserId,
      writeAllowed: true,
      postStatus: "ACTIVE",
      postStatusCheckedAt: new Date(),
    });
  }

  /**
   * Opens or syncs the group chat room for a Flow 12 SocialSession.
   * Only the session host and active participants are permitted to enter.
   */
  async openSocialSession(actorUserId: string, sessionId: string): Promise<ConversationDoc> {
    if (!this.passPosts.getSocialSession) {
      throw Errors.coreUnavailable();
    }
    let session;
    try {
      session = await this.passPosts.getSocialSession(sessionId);
    } catch (error) {
      this.telemetry.logger.warn({ err: error, sessionId }, "booking_core.social_session.unavailable");
      throw Errors.coreUnavailable();
    }
    if (!session) throw Errors.socialSessionNotFound();
    const participants = Array.from(new Set(session.memberUserIds)).sort();
    if (!participants.includes(actorUserId)) throw Errors.conversationForbidden();

    const writeAllowed = !["CANCELLED", "COMPLETED"].includes(session.status);
    const key = `session:${sessionId}`;
    const now = new Date();
    const existing = await this.conversations
      .findOne({ type: "SOCIAL_SESSION", contextId: sessionId, pairKey: key })
      .lean<ConversationDoc>();
    if (existing) {
      await this.conversations.updateOne(
        { id: existing.id },
        {
          $set: {
            participants,
            title: session.title,
            writeAllowed,
            postStatusCheckedAt: now,
            updatedAt: now,
          },
        },
      );
      if (existing.writeAllowed && !writeAllowed) {
        this.realtime.conversationUpdated({ id: existing.id, participants, writeAllowed: false });
      }
      return {
        ...existing,
        participants,
        title: session.title,
        writeAllowed,
        postStatusCheckedAt: now,
        updatedAt: now,
      };
    }

    try {
      return (
        await this.conversations.create({
          id: randomUUID(),
          type: "SOCIAL_SESSION",
          contextId: sessionId,
          title: session.title,
          participants,
          pairKey: key,
          sellerUserId: session.hostUserId,
          buyerUserId: null,
          writeAllowed,
          postStatus: null,
          postStatusCheckedAt: now,
          createdAt: now,
          updatedAt: now,
        })
      ).toObject();
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const raced = await this.conversations
        .findOne({ type: "SOCIAL_SESSION", contextId: sessionId, pairKey: key })
        .lean<ConversationDoc>();
      if (!raced) throw error;
      return raced;
    }
  }

  private async insertOrGet(
    fields: Omit<ConversationDoc, "id" | "pairKey" | "createdAt" | "updatedAt">,
  ): Promise<ConversationDoc> {
    const key = pairKey(fields.participants[0], fields.participants[1]);
    const now = new Date();
    try {
      return (
        await this.conversations.create({ ...fields, id: randomUUID(), pairKey: key, createdAt: now, updatedAt: now })
      ).toObject();
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const existing = await this.conversations
        .findOne({ type: fields.type, contextId: fields.contextId, pairKey: key })
        .lean<ConversationDoc>();
      if (!existing) throw error;
      return existing;
    }
  }

  /**
   * Membership gate for every read/write. Unknown ids and other people's rooms produce the same 403
   * so room ids cannot be probed.
   */
  async requireMember(actorUserId: string, conversationId: string): Promise<ConversationDoc> {
    const conversation = await this.conversations.findOne({ id: conversationId }).lean<ConversationDoc>();
    if (!conversation || !conversation.participants.includes(actorUserId)) throw Errors.conversationForbidden();
    return conversation;
  }

  /** Write gate: PRIVATE needs friendship; PASS_BOOKING needs ACTIVE post; SOCIAL_SESSION needs open session. */
  async ensureWritable(conversation: ConversationDoc): Promise<void> {
    if (conversation.type === "PRIVATE") {
      const [a, b] = conversation.participants;
      if (await this.friendships.areFriends(a, b)) return;
      if (conversation.writeAllowed) await this.friendships.setPrivateWritable(a, b, false);
      throw Errors.notFriends();
    }
    if (conversation.type === "SOCIAL_SESSION") {
      if (!conversation.writeAllowed || !conversation.contextId) throw Errors.readOnly();
      const checkedAt = conversation.postStatusCheckedAt?.getTime() ?? 0;
      if (Date.now() - checkedAt < this.passStatusTtlMs) return;
      if (!this.passPosts.getSocialSession) return;
      let session;
      try {
        session = await this.passPosts.getSocialSession(conversation.contextId);
      } catch (error) {
        if (!(error instanceof BookingCoreUnavailable)) throw error;
        this.telemetry.logger.warn({ sessionId: conversation.contextId }, "booking_core.social_session.unavailable");
        throw Errors.coreUnavailable();
      }
      if (!session || ["CANCELLED", "COMPLETED"].includes(session.status)) {
        await this.conversations.updateOne(
          { id: conversation.id, writeAllowed: true },
          { $set: { writeAllowed: false, postStatusCheckedAt: new Date(), updatedAt: new Date() } },
        );
        this.realtime.conversationUpdated({
          id: conversation.id,
          participants: conversation.participants,
          writeAllowed: false,
        });
        throw Errors.readOnly();
      }
      await this.conversations.updateOne(
        { id: conversation.id, writeAllowed: true },
        {
          $set: {
            participants: Array.from(new Set(session.memberUserIds)).sort(),
            title: session.title,
            postStatusCheckedAt: new Date(),
          },
        },
      );
      return;
    }
    if (!conversation.writeAllowed || !conversation.contextId) throw Errors.readOnly();
    const checkedAt = conversation.postStatusCheckedAt?.getTime() ?? 0;
    if (Date.now() - checkedAt < this.passStatusTtlMs) return;
    let post;
    try {
      post = await this.passPosts.getPassPost(conversation.contextId);
    } catch (error) {
      if (!(error instanceof BookingCoreUnavailable)) throw error;
      this.telemetry.logger.warn({ postId: conversation.contextId }, "booking_core.pass_post.unavailable");
      throw Errors.coreUnavailable();
    }
    if (!post || post.status !== "ACTIVE") {
      await this.lockPassConversations(conversation.contextId, post?.status ?? "CANCELLED");
      throw Errors.readOnly();
    }
    await this.conversations.updateOne(
      { id: conversation.id, writeAllowed: true },
      { $set: { postStatusCheckedAt: new Date() } },
    );
  }

  /** Makes every PASS_BOOKING room of the post read-only (monotonic: never reopens) and notifies sockets. */
  async lockPassConversations(postId: string, status: PassPostStatus): Promise<number> {
    const affected = await this.conversations
      .find({ type: "PASS_BOOKING", contextId: postId, writeAllowed: true })
      .lean<ConversationDoc[]>();
    if (!affected.length) return 0;
    const now = new Date();
    await this.conversations.updateMany(
      { id: { $in: affected.map((c) => c.id) }, writeAllowed: true },
      { $set: { writeAllowed: false, postStatus: status, postStatusCheckedAt: now, updatedAt: now } },
    );
    for (const conversation of affected)
      this.realtime.conversationUpdated({ id: conversation.id, participants: conversation.participants, writeAllowed: false });
    return affected.length;
  }

  async touch(conversationId: string, at: Date): Promise<void> {
    await this.conversations.updateOne({ id: conversationId, updatedAt: { $lt: at } }, { $set: { updatedAt: at } });
  }
}
