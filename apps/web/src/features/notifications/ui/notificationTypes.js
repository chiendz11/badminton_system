// Notification `type` is the domain event type (contracts/events/domain-event.schema.json).
// The server already writes a Vietnamese title; these are icon + fallback title.
const STYLES = {
  pass: { icon: "fa-ticket-alt", bg: "bg-yellow-500", border: "border-yellow-500" },
  booking: { icon: "fa-calendar-check", bg: "bg-green-600", border: "border-green-600" },
  payment: { icon: "fa-credit-card", bg: "bg-indigo-600", border: "border-indigo-600" },
  social: { icon: "fa-user-friends", bg: "bg-pink-600", border: "border-pink-600" },
  chat: { icon: "fa-comment-dots", bg: "bg-sky-600", border: "border-sky-600" },
  system: { icon: "fa-bell", bg: "bg-blue-600", border: "border-blue-600" },
  alert: { icon: "fa-exclamation-triangle", bg: "bg-red-600", border: "border-red-600" },
};

const TYPES = {
  "booking.pass-created.v1": ["pass", "Đăng tin pass thành công"],
  "booking.pass-interest-added.v1": ["pass", "Có người quan tâm tin pass"],
  "booking.pass-transferred.v1": ["pass", "Chuyển nhượng sân"],
  "booking.pass-closed.v1": ["pass", "Tin pass đã đóng"],
  "booking.payment-reconciliation.v1": ["payment", "Thanh toán cần đối soát"],
  "booking.reminder.v1": ["booking", "Nhắc lịch chơi"],
  "booking.series-confirmed.v1": ["booking", "Đặt lịch cố định thành công"],
  "booking.center-assigned.v1": ["booking", "Phân công cơ sở"],
  "social.message-created.v1": ["chat", "Tin nhắn mới"],
  "social.friendship-requested.v1": ["social", "Lời mời kết bạn"],
  "social.friendship-accepted.v1": ["social", "Lời mời kết bạn đã được chấp nhận"],
  "identity.user-updated.v1": ["system", "Tài khoản đã được cập nhật"],
  "notification.broadcast.v1": ["system", "Thông báo hệ thống"],
  "notification.urgent.v1": ["alert", "Thông báo khẩn"],
  "contract.status-changed.v1": ["system", "Hợp đồng"],
  "contract.expiry-reminder.v1": ["system", "Hợp đồng sắp hết hạn"],
};

export function notificationStyle(type) {
  const [kind, title] = TYPES[type] || ["system", "Thông báo"];
  return { ...STYLES[kind], title };
}

export function timeAgo(iso, now = Date.now()) {
  const seconds = Math.floor((now - Date.parse(iso)) / 1000);
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return "Vừa xong";
  const steps = [
    [31536000, "năm"],
    [2592000, "tháng"],
    [86400, "ngày"],
    [3600, "giờ"],
    [60, "phút"],
  ];
  for (const [size, unit] of steps)
    if (seconds >= size) return `${Math.floor(seconds / size)} ${unit} trước`;
  return "Vừa xong";
}
