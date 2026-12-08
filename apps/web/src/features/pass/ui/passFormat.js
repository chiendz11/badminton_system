export const formatVnd = (amount) =>
  new Intl.NumberFormat("vi-VN", { style: "currency", currency: "VND" }).format(
    Number(amount) || 0,
  );

const pad = (n) => String(n).padStart(2, "0");
export const minuteToHHmm = (minute) => `${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;

// "2030-01-07" → "07/01/2030" without timezone shifts.
export function formatDate(isoDate) {
  if (typeof isoDate !== "string") return "";
  const [y, m, d] = isoDate.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : isoDate;
}

// Collapse consecutive hourly slots into ranges: [1020,1080,1200] → "17:00–19:00, 20:00–21:00".
export function slotRanges(slots = []) {
  const sorted = [...slots].sort((a, b) => a - b);
  const ranges = [];
  for (const start of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && last[1] === start) last[1] = start + 60;
    else ranges.push([start, start + 60]);
  }
  return ranges.map(([a, b]) => `${minuteToHHmm(a)}–${minuteToHHmm(b)}`).join(", ");
}

export function discountPercent(originalPrice, resalePrice) {
  if (!originalPrice || resalePrice >= originalPrice) return 0;
  return Math.round(((originalPrice - resalePrice) / originalPrice) * 100);
}

// Effective status: an ACTIVE post past expiresAt is shown as expired even if
// the expiry worker has not swept it yet.
export function effectiveStatus(post, now = Date.now()) {
  if (post?.status === "ACTIVE" && Date.parse(post.expiresAt) <= now) return "EXPIRED";
  return post?.status;
}

export const STATUS_BADGE = {
  ACTIVE: { label: "ĐANG BÁN", className: "bg-green-600 text-white" },
  SOLD: { label: "ĐÃ BÁN", className: "bg-gray-600 text-white" },
  EXPIRED: { label: "HẾT HẠN", className: "bg-red-500 text-white" },
  CANCELLED: { label: "ĐÃ GỠ", className: "bg-gray-400 text-white" },
};

export const ELIGIBILITY_REASONS = {
  NOT_OWNER: "Bạn không còn là chủ của booking này.",
  BOOKING_NOT_CONFIRMED: "Booking chưa được xác nhận nên chưa thể pass.",
  BOOKING_STARTED: "Booking đã đến giờ chơi hoặc sắp bắt đầu, không thể pass nữa.",
  POST_EXISTS: "Booking này đã có tin pass đang mở trên Chợ Pass.",
  PAYMENT_NOT_SETTLED: "Booking chưa thanh toán xong nên chưa thể pass.",
};

export const shortId = (id) => (typeof id === "string" && id.length > 8 ? `…${id.slice(-6)}` : id || "");
