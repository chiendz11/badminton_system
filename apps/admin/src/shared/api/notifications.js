import http from "./http.js";

export const NOTIFICATIONS_CHANGED_EVENT = "badminton:admin-notifications-changed";

export function announceNotificationsChanged() {
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
}

export async function listNotifications({ unread, cursor, limit } = {}) {
  const params = {};
  if (unread !== undefined) params.unread = String(Boolean(unread));
  if (cursor) params.cursor = cursor;
  if (limit !== undefined) params.limit = limit;
  const { data } = await http.get("/api/notifications", { params });
  return data;
}

export async function getUnreadCount() {
  const { data } = await http.get("/api/notifications/unread-count");
  return data;
}

export async function markNotificationRead(notificationId) {
  await http.put(`/api/notifications/${encodeURIComponent(notificationId)}/read`);
}

export async function markAllNotificationsRead() {
  await http.put("/api/notifications/read-all");
}

export async function deleteNotification(notificationId) {
  await http.delete(`/api/notifications/${encodeURIComponent(notificationId)}`);
}

export async function deleteReadNotifications() {
  const { data } = await http.delete("/api/notifications", {
    params: { read: "true" },
  });
  return data;
}

export async function sendBroadcastNotification(payload, idempotencyKey) {
  const headers = idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {};
  const { data } = await http.post("/api/notifications/broadcast", payload, {
    headers,
  });
  return data;
}

export async function sendUrgentNotification(payload, idempotencyKey) {
  const headers = idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {};
  const { data } = await http.post("/api/notifications/urgent", payload, {
    headers,
  });
  return data;
}
