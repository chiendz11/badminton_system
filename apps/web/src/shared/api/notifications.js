import http from "./http.js";

// Notification service via gateway (/api/notifications → service /api/v1/notifications).
// Lives in shared/ because the header bell (shared/ui) and the
// notifications page (features/notifications) both use it.

export async function getUnreadCount() {
  const { data } = await http.get("/api/notifications/unread-count");
  return {
    unreadCount: Number(data?.unreadCount) || 0,
    urgentUnreadCount: Number(data?.urgentUnreadCount) || 0,
  };
}

/** @param {{unread?: boolean, cursor?: string, limit?: number}} [options] */
export async function listNotifications({ unread, cursor, limit = 20 } = {}) {
  const params = { limit };
  if (unread) params.unread = true;
  if (cursor) params.cursor = cursor;
  const { data } = await http.get("/api/notifications", { params });
  return { items: data?.items ?? [], nextCursor: data?.nextCursor ?? null };
}

export async function markNotificationRead(notificationId) {
  await http.put(`/api/notifications/${encodeURIComponent(notificationId)}/read`);
}

export async function markAllNotificationsRead() {
  await http.put("/api/notifications/read-all");
}

// The bell listens for this so the badge drops as soon as the page marks
// something read, instead of waiting for the next 30 s poll.
export const NOTIFICATIONS_CHANGED_EVENT = "badminton:notifications-changed";
export function announceNotificationsChanged() {
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
}
