import http from "../../../shared/api/http.js";

// Gateway paths from contracts/notification/openapi.json (x-gateway-path):
// DELETE /api/notifications/{id} → 204 (404 when it is already gone, 409 URGENT_UNREAD
// for an unread URGENT one); DELETE /api/notifications?read=true → {deletedCount}.

export async function deleteNotification(notificationId) {
  await http.delete(`/api/notifications/${encodeURIComponent(notificationId)}`);
}

export async function deleteReadNotifications() {
  const { data } = await http.delete("/api/notifications", { params: { read: true } });
  return { deletedCount: Number(data?.deletedCount) || 0 };
}
