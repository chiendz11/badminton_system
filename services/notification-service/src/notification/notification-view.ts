import type { Model } from "mongoose";
import type { NotificationDoc } from "./schemas";

export interface NotificationView {
  id: string;
  recipientUserId: string;
  eventId: string;
  type: string;
  title?: string;
  message: string;
  priority: "NORMAL" | "HIGH" | "URGENT";
  deepLink?: { type: string; targetId: string; urlPath?: string };
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
}

export function toView(doc: NotificationDoc): NotificationView {
  return {
    id: doc._id,
    recipientUserId: doc.recipientUserId,
    eventId: doc.eventId,
    type: doc.type,
    ...(doc.title ? { title: doc.title } : {}),
    message: doc.message,
    priority: doc.priority,
    ...(doc.deepLink
      ? {
          deepLink: {
            type: doc.deepLink.type,
            targetId: doc.deepLink.targetId,
            ...(doc.deepLink.urlPath ? { urlPath: doc.deepLink.urlPath } : {}),
          },
        }
      : {}),
    isRead: doc.isRead,
    readAt: doc.readAt ? new Date(doc.readAt).toISOString() : null,
    createdAt: new Date(doc.createdAt).toISOString(),
  };
}

export interface UnreadCounts {
  unreadCount: number;
  urgentUnreadCount: number;
}

/** IN_APP rows the user still sees: `deletedAt: null` also matches rows written before soft delete existed. */
export const visibleInApp = (userId: string) => ({ recipientUserId: userId, channel: "IN_APP" as const, deletedAt: null });

/** In-app unread totals of one user, as returned by GET /notifications/unread-count. Deleted rows never count. */
export async function unreadCounts(model: Model<NotificationDoc>, userId: string): Promise<UnreadCounts> {
  const base = { ...visibleInApp(userId), isRead: false };
  const [unreadCount, urgentUnreadCount] = await Promise.all([
    model.countDocuments(base),
    model.countDocuments({ ...base, priority: "URGENT" }),
  ]);
  return { unreadCount, urgentUnreadCount };
}
