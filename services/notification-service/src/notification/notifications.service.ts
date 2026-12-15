import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model, QueryFilter } from "mongoose";
import { NotificationRealtime } from "../realtime/notification-realtime";
import { unreadCounts, toView, visibleInApp } from "./notification-view";
import { NOTIFICATION_MODEL, type NotificationDoc } from "./schemas";

export { toView, type NotificationView } from "./notification-view";

/** Bulk delete works in pages of this size; each page is one `notification.deleted` push. */
export const DELETE_BATCH = 500;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encodeCursor(doc: NotificationDoc) {
  return Buffer.from(JSON.stringify([new Date(doc.createdAt).getTime(), doc._id])).toString("base64url");
}

function decodeCursor(cursor: string): { createdAt: Date; id: string } {
  try {
    const [ms, id] = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!Number.isSafeInteger(ms) || typeof id !== "string" || !UUID.test(id)) throw new Error();
    return { createdAt: new Date(ms), id: id.toLowerCase() };
  } catch {
    throw new BadRequestException("cursor không hợp lệ");
  }
}

/** In-app inbox of the calling user. The recipient is always the actor; no admin bypass. */
@Injectable()
export class NotificationsService {
  constructor(
    @InjectModel(NOTIFICATION_MODEL) private readonly notifications: Model<NotificationDoc>,
    @Inject(NotificationRealtime) private readonly realtime: NotificationRealtime,
  ) {}

  async list(userId: string, options: { unread?: boolean; cursor?: string; limit?: number }) {
    const limit = options.limit ?? 20;
    const filter: QueryFilter<NotificationDoc> = { ...visibleInApp(userId) };
    if (options.unread !== undefined) filter.isRead = !options.unread;
    if (options.cursor) {
      const { createdAt, id } = decodeCursor(options.cursor);
      filter.$or = [{ createdAt: { $lt: createdAt } }, { createdAt, _id: { $lt: id } }];
    }
    const rows = await this.notifications
      .find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean<NotificationDoc[]>();
    const page = rows.slice(0, limit);
    return {
      items: page.map(toView),
      nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
    };
  }

  /** Ids are stored lower case; an upper-case UUID from a client must find the same row. */
  private normalizeId(notificationId: string) {
    if (!UUID.test(notificationId)) throw new BadRequestException("notificationId phải là UUID");
    return notificationId.toLowerCase();
  }

  /** The actor's own, not deleted IN_APP row; anything else is reported as missing so its existence does not leak. */
  private async ownRow(userId: string, notificationId: string) {
    const row = await this.notifications
      .findOne({ _id: notificationId, ...visibleInApp(userId) })
      .select({ _id: 1, isRead: 1, priority: 1 })
      .lean<Pick<NotificationDoc, "_id" | "isRead" | "priority">>();
    if (!row) throw new NotFoundException("Không tìm thấy thông báo");
    return row;
  }

  async markRead(userId: string, rawId: string) {
    const notificationId = this.normalizeId(rawId);
    const row = await this.ownRow(userId, notificationId);
    if (row.isRead) return;
    const result = await this.notifications.updateOne(
      { _id: notificationId, ...visibleInApp(userId), isRead: false },
      { $set: { isRead: true, readAt: new Date() } },
    );
    // Other tabs of the same user mark that row read; never awaited so the response does not wait on it.
    if (result.modifiedCount > 0) void this.realtime.notifyReadState(userId, { notificationIds: [notificationId] });
  }

  async markAllRead(userId: string) {
    await this.notifications.updateMany(
      { ...visibleInApp(userId), isRead: false },
      { $set: { isRead: true, readAt: new Date() } },
    );
    void this.realtime.notifyReadState(userId, { all: true });
  }

  /**
   * Soft-deletes one of the actor's notifications (sets deletedAt). A second delete answers 404 like
   * any id the actor cannot see. An unread URGENT notification must be read first (409 URGENT_UNREAD),
   * so a safety alert is never dismissed unseen.
   */
  async remove(userId: string, rawId: string) {
    const notificationId = this.normalizeId(rawId);
    const row = await this.ownRow(userId, notificationId);
    if (row.priority === "URGENT" && !row.isRead)
      throw new ConflictException({
        code: "URGENT_UNREAD",
        message: "Thông báo khẩn cần được đọc trước khi xoá",
      });
    const result = await this.notifications.updateOne(
      // Unread URGENT is excluded again in the filter: reading is one way, so this only guards stale data.
      { _id: notificationId, ...visibleInApp(userId), $or: [{ priority: { $ne: "URGENT" } }, { isRead: true }] },
      { $set: { deletedAt: new Date() } },
    );
    // Lost a race with another delete of the same row: it is already gone for this user.
    if (result.modifiedCount === 0) throw new NotFoundException("Không tìm thấy thông báo");
    void this.realtime.notifyDeleted(userId, [notificationId]);
  }

  /** Soft-deletes every read notification of the actor, page by page; unread ones (URGENT included) stay. */
  async removeRead(userId: string) {
    const now = new Date();
    let deletedCount = 0;
    for (;;) {
      const page = await this.notifications
        .find({ ...visibleInApp(userId), isRead: true })
        .select({ _id: 1 })
        .limit(DELETE_BATCH)
        .lean<Array<Pick<NotificationDoc, "_id">>>();
      if (page.length === 0) break;
      const ids = page.map((row) => row._id);
      const result = await this.notifications.updateMany(
        { _id: { $in: ids }, ...visibleInApp(userId), isRead: true },
        { $set: { deletedAt: now } },
      );
      deletedCount += result.modifiedCount;
      if (result.modifiedCount > 0) void this.realtime.notifyDeleted(userId, ids);
      if (page.length < DELETE_BATCH) break;
    }
    return { deletedCount };
  }

  unreadCount(userId: string) {
    return unreadCounts(this.notifications, userId);
  }
}
