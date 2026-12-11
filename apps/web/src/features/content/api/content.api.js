import http from "../../../shared/api/http.js";

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

/** Khóa khử trùng lặp cho mỗi lần người dùng bấm gửi (contract: 8–128 ký tự A-Za-z0-9_-). */
export function newIdempotencyKey() {
  const raw = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  const key = `web-${raw}`;
  return KEY_PATTERN.test(key) ? key : `web-${Date.now()}`;
}

export const REPORT_REASONS = {
  SPAM: "Spam / quảng cáo",
  OFFENSIVE: "Ngôn từ xúc phạm",
  FALSE_INFORMATION: "Thông tin sai sự thật",
  OTHER: "Lý do khác",
};

/** Tin/sự kiện đã duyệt (công khai, không cần đăng nhập). */
export async function listPublishedNews({ limit = 6, cursor, centerId, category } = {}) {
  const { data } = await http.get("/api/content/news", {
    params: { limit, cursor, centerId, category },
    skipAuth: true,
  });
  return data; // { items, nextCursor }
}

/** Đánh giá PUBLISHED của một trung tâm + điểm trung bình. */
export async function listCenterReviews(centerId, { limit = 5, cursor } = {}) {
  const { data } = await http.get(
    `/api/content/centers/${encodeURIComponent(centerId)}/reviews`,
    { params: { limit, cursor }, skipAuth: true },
  );
  return data; // { items, nextCursor, averageStars, totalReviews }
}

export async function createReview(centerId, { bookingId, stars, comment }, key = newIdempotencyKey()) {
  const { data } = await http.post(
    `/api/content/centers/${encodeURIComponent(centerId)}/reviews`,
    { bookingId, stars, comment },
    { headers: { "Idempotency-Key": key } },
  );
  return data;
}

export async function reportReview(reviewId, { reason, details }, key = newIdempotencyKey()) {
  const body = { reason };
  if (details && details.trim()) body.details = details.trim();
  const { data } = await http.post(
    `/api/content/reviews/${encodeURIComponent(reviewId)}/report`,
    body,
    { headers: { "Idempotency-Key": key } },
  );
  return data;
}

/** Chuyển lỗi HTTP thành thông báo thân thiện, không lộ chi tiết nội bộ. */
export function describeContentError(error, fallback = "Có lỗi xảy ra, vui lòng thử lại.") {
  const status = error?.response?.status;
  const serverMessage = error?.response?.data?.message;
  if (status === 401) return "Bạn cần đăng nhập để thực hiện thao tác này.";
  if (status === 403) {
    return typeof serverMessage === "string" && serverMessage
      ? serverMessage
      : "Bạn không có quyền thực hiện thao tác này.";
  }
  if (status === 404) return "Nội dung không còn tồn tại.";
  if (status === 409) {
    return typeof serverMessage === "string" && serverMessage
      ? serverMessage
      : "Thao tác này đã được thực hiện trước đó.";
  }
  if (status === 429) return "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút.";
  if (status === 503) return "Hệ thống đang bận, vui lòng thử lại sau.";
  if (status === 400 && Array.isArray(serverMessage)) return serverMessage.join("; ");
  if (status === 400 && typeof serverMessage === "string") return serverMessage;
  return fallback;
}

const SAFE_URL = /^https?:\/\//i;
/** Chỉ cho phép http(s) để tránh liên kết javascript: từ nội dung do người dùng nhập. */
export const safeExternalUrl = (url) => (typeof url === "string" && SAFE_URL.test(url) ? url : null);
