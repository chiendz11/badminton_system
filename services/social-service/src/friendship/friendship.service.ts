import { Inject, Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { randomUUID } from "node:crypto";
import { AppError } from "../common/http/app-error";
import { afterCursor, decodeCursor, page } from "../common/http/cursor";
import { DisplayNameService, nameOf, type DisplayNames } from "../directory/display-names";
import { directoryUnavailable } from "../directory/directory.service";
import { DirectoryUnavailableError, USER_DIRECTORY, type UserDirectory } from "../directory/user-directory";
import { SOCIAL_EVENT_TYPES } from "../events/envelope";
import { OutboxService } from "../events/outbox.service";
import { REALTIME, type RealtimeNotifier } from "../gateway/realtime";
import { isDuplicateKey, MODELS, pairKey, type ConversationDoc, type FriendshipDoc } from "../persistence/schemas";

export interface FriendshipView {
  id: string;
  requesterUserId: string;
  targetUserId: string;
  requesterDisplayName: string | null;
  targetDisplayName: string | null;
  status: FriendshipDoc["status"];
}

export function toFriendshipView(doc: FriendshipDoc, names?: DisplayNames): FriendshipView {
  return {
    id: doc.id,
    requesterUserId: doc.requesterUserId,
    targetUserId: doc.targetUserId,
    requesterDisplayName: nameOf(names, doc.requesterUserId),
    targetDisplayName: nameOf(names, doc.targetUserId),
    status: doc.status,
  };
}

const notFound = () => new AppError(404, "FRIENDSHIP_NOT_FOUND", "Không tìm thấy lời mời kết bạn");
const stateChanged = (now: FriendshipDoc) =>
  new AppError(409, "FRIENDSHIP_STATE_CHANGED", "Quan hệ vừa thay đổi, vui lòng tải lại", {
    friendshipId: now.id,
    status: now.status,
  });

/** Upper bound on PENDING requests one user has sent and nobody has answered yet. */
export const MAX_PENDING_SENT_REQUESTS = 100;

@Injectable()
export class FriendshipService {
  constructor(
    @InjectModel(MODELS.Friendship) private readonly friendships: Model<FriendshipDoc>,
    @InjectModel(MODELS.Conversation) private readonly conversations: Model<ConversationDoc>,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(DisplayNameService) private readonly names: DisplayNameService,
    @Inject(REALTIME) private readonly realtime: RealtimeNotifier,
    @Inject(USER_DIRECTORY) private readonly directory: UserDirectory,
  ) {}

  /** The target must be a user Identity knows and has not locked; fail closed if that cannot be checked. */
  private async assertActiveUser(userId: string): Promise<void> {
    let active: boolean;
    try {
      active = await this.directory.isActiveUser(userId);
    } catch (error) {
      if (error instanceof DirectoryUnavailableError) throw directoryUnavailable();
      throw error;
    }
    if (!active) throw new AppError(404, "USER_NOT_FOUND", "Không tìm thấy người dùng");
  }

  /** A new request is refused once the sender has MAX_PENDING_SENT_REQUESTS unanswered ones. */
  private async assertPendingQuota(actorUserId: string, key: string): Promise<void> {
    const pending = await this.friendships.countDocuments({ requesterUserId: actorUserId, status: "PENDING" });
    if (pending < MAX_PENDING_SENT_REQUESTS) return;
    // Repeating an existing request is not a new one: let it reach the duplicate handling below.
    if (await this.friendships.findOne({ pairKey: key }).lean<FriendshipDoc>()) return;
    throw new AppError(
      429,
      "TOO_MANY_PENDING_REQUESTS",
      `Bạn đang có ${MAX_PENDING_SENT_REQUESTS} lời mời chưa được trả lời; hãy chờ hoặc huỷ bớt trước khi gửi thêm`,
      { limit: MAX_PENDING_SENT_REQUESTS },
    );
  }

  private async present(docs: FriendshipDoc[]): Promise<FriendshipView[]> {
    const names = await this.names.lookup(docs.flatMap((doc) => [doc.requesterUserId, doc.targetUserId]));
    return docs.map((doc) => toFriendshipView(doc, names));
  }

  /** The caller's side of an existing friendship; strangers and unknown ids get the same 404. */
  private async ownFriendship(actorUserId: string, friendshipId: string): Promise<FriendshipDoc> {
    const existing = await this.friendships.findOne({ id: friendshipId }).lean<FriendshipDoc>();
    if (!existing || (existing.requesterUserId !== actorUserId && existing.targetUserId !== actorUserId))
      throw notFound();
    return existing;
  }

  async list(actorUserId: string, cursor?: string, limit = 20) {
    const position = decodeCursor(cursor);
    const rows = await this.friendships
      .find({
        $and: [{ $or: [{ requesterUserId: actorUserId }, { targetUserId: actorUserId }] }, afterCursor("createdAt", position)],
      })
      .sort({ createdAt: -1, id: -1 })
      .limit(limit + 1)
      .lean<FriendshipDoc[]>();
    const result = page(rows, limit, (row) => ({ at: row.createdAt, id: row.id }));
    return { items: await this.present(result.items), nextCursor: result.nextCursor };
  }

  async request(actorUserId: string, targetUserId: string, correlationId: string): Promise<FriendshipView> {
    if (actorUserId === targetUserId)
      throw new AppError(400, "SELF_FRIENDSHIP", "Không thể tự kết bạn với chính mình");
    await this.assertActiveUser(targetUserId);
    const key = pairKey(actorUserId, targetUserId);
    await this.assertPendingQuota(actorUserId, key);
    const now = new Date();
    let doc: FriendshipDoc;
    try {
      doc = (
        await this.friendships.create({
          id: randomUUID(),
          requesterUserId: actorUserId,
          targetUserId,
          pairKey: key,
          status: "PENDING",
          createdAt: now,
          updatedAt: now,
        })
      ).toObject();
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const existing = await this.friendships.findOne({ pairKey: key }).lean<FriendshipDoc>();
      if (!existing) throw error;
      // Repeating one's own pending request is a no-op; any other existing relationship is a conflict.
      if (existing.status !== "PENDING" || existing.requesterUserId !== actorUserId)
        throw new AppError(409, "FRIENDSHIP_EXISTS", "Hai người đã có quan hệ bạn bè hoặc lời mời đang chờ", {
          friendshipId: existing.id,
          status: existing.status,
        });
      doc = existing;
    }
    await this.outbox.record({
      dedupeKey: `friendship-requested:${doc.id}`,
      type: SOCIAL_EVENT_TYPES.friendshipRequested,
      aggregateId: doc.id,
      correlationId,
      payload: { friendshipId: doc.id, requesterUserId: doc.requesterUserId, targetUserId: doc.targetUserId },
    });
    return (await this.present([doc]))[0];
  }

  /** Only the target may accept; accepting an ACCEPTED friendship returns it unchanged. */
  async accept(actorUserId: string, friendshipId: string, correlationId: string): Promise<FriendshipView> {
    const existing = await this.ownFriendship(actorUserId, friendshipId);
    if (existing.targetUserId !== actorUserId)
      throw new AppError(403, "FRIENDSHIP_ACCEPT_FORBIDDEN", "Chỉ người được mời mới có thể chấp nhận");
    if (existing.status !== "PENDING" && existing.status !== "ACCEPTED")
      throw new AppError(409, "FRIENDSHIP_NOT_PENDING", "Lời mời không còn ở trạng thái chờ");
    let updated = existing;
    if (existing.status === "PENDING") {
      // Conditional on PENDING: a request withdrawn (deleted) meanwhile must not be answered with the
      // stale row as if it had been accepted.
      const changed = await this.friendships
        .findOneAndUpdate(
          { id: friendshipId, status: "PENDING" },
          { $set: { status: "ACCEPTED", updatedAt: new Date() } },
          { new: true },
        )
        .lean<FriendshipDoc>();
      if (changed) updated = changed;
      else {
        const now = await this.friendships.findOne({ id: friendshipId }).lean<FriendshipDoc>();
        if (!now) throw notFound();
        if (now.status !== "ACCEPTED") throw stateChanged(now);
        updated = now;
      }
    }
    if (updated.status === "ACCEPTED") {
      await this.setPrivateWritable(updated.requesterUserId, updated.targetUserId, true);
      await this.outbox.record({
        dedupeKey: `friendship-accepted:${updated.id}`,
        type: SOCIAL_EVENT_TYPES.friendshipAccepted,
        aggregateId: updated.id,
        correlationId,
        payload: {
          friendshipId: updated.id,
          requesterUserId: updated.requesterUserId,
          targetUserId: updated.targetUserId,
        },
      });
    }
    return (await this.present([updated]))[0];
  }

  /**
   * Only the target declines a PENDING request. The relationship is deleted (not kept as REJECTED) so
   * either side can send a new request later and search shows the pair as NONE again.
   */
  async decline(actorUserId: string, friendshipId: string): Promise<void> {
    const existing = await this.ownFriendship(actorUserId, friendshipId);
    if (existing.targetUserId !== actorUserId)
      throw new AppError(403, "FRIENDSHIP_DECLINE_FORBIDDEN", "Chỉ người được mời mới có thể từ chối");
    if (existing.status !== "PENDING")
      throw new AppError(409, "FRIENDSHIP_NOT_PENDING", "Lời mời không còn ở trạng thái chờ");
    // The requester may have withdrawn it meanwhile: that is a 404, not a successful decline.
    await this.deleteIfUnchanged(existing, { goneIsNotFound: true });
  }

  /**
   * DELETE /friendships/{id}: the requester withdraws a PENDING request, or either side ends an
   * ACCEPTED friendship. Ending a friendship makes their PRIVATE conversation read-only.
   */
  async remove(actorUserId: string, friendshipId: string): Promise<void> {
    const existing = await this.ownFriendship(actorUserId, friendshipId);
    if (existing.status === "PENDING" && existing.requesterUserId !== actorUserId)
      throw new AppError(403, "FRIENDSHIP_CANCEL_FORBIDDEN", "Chỉ người gửi mới có thể huỷ lời mời; hãy từ chối lời mời");
    if (existing.status !== "PENDING" && existing.status !== "ACCEPTED")
      throw new AppError(409, "FRIENDSHIP_NOT_REMOVABLE", "Quan hệ này không thể huỷ");
    await this.deleteIfUnchanged(existing);
    if (existing.status === "ACCEPTED")
      await this.setPrivateWritable(existing.requesterUserId, existing.targetUserId, false);
  }

  /**
   * Deletes only if the status did not change meanwhile (409 otherwise). A row already gone counts as
   * done for DELETE (both sides ending the same friendship), and as 404 when `goneIsNotFound`.
   */
  private async deleteIfUnchanged(existing: FriendshipDoc, options: { goneIsNotFound?: boolean } = {}): Promise<void> {
    const deleted = await this.friendships.deleteOne({ id: existing.id, status: existing.status });
    if (deleted.deletedCount === 1) return;
    const now = await this.friendships.findOne({ id: existing.id }).lean<FriendshipDoc>();
    if (now) throw stateChanged(now);
    if (options.goneIsNotFound) throw notFound();
  }

  /**
   * Mirrors the friendship on the pair's PRIVATE room so clients can show it read-only. Sending is
   * still gated by areFriends(), so a crash before this update cannot let a non-friend write.
   */
  async setPrivateWritable(a: string, b: string, writeAllowed: boolean): Promise<void> {
    const filter = { type: "PRIVATE" as const, contextId: null, pairKey: pairKey(a, b), writeAllowed: !writeAllowed };
    const room = await this.conversations.findOneAndUpdate(filter, { $set: { writeAllowed } }, { new: true }).lean<ConversationDoc>();
    if (room) this.realtime.conversationUpdated({ id: room.id, participants: room.participants, writeAllowed });
  }

  async areFriends(a: string, b: string): Promise<boolean> {
    return (await this.friendships.exists({ pairKey: pairKey(a, b), status: "ACCEPTED" })) !== null;
  }
}
