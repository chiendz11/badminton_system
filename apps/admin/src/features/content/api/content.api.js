import http from "../../../shared/api/http.js";

const KEY_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

/** Khóa khử trùng lặp cho mỗi thao tác ghi (contract: 8–128 ký tự A-Za-z0-9_-). */
export function newIdempotencyKey() {
  const raw = globalThis.crypto?.randomUUID
    ? globalThis.crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  const key = `admin-${raw}`;
  return KEY_PATTERN.test(key) ? key : `admin-${Date.now()}`;
}

export const NEWS_STATUS_LABELS = {
  DRAFT: "Nháp",
  PENDING_REVIEW: "Chờ duyệt",
  PUBLISHED: "Đã đăng",
  REJECTED: "Bị từ chối",
  ARCHIVED: "Đã lưu trữ",
};

export const REPORT_REASONS = {
  SPAM: "Spam / quảng cáo",
  OFFENSIVE: "Ngôn từ xúc phạm",
  FALSE_INFORMATION: "Thông tin sai sự thật",
  OTHER: "Lý do khác",
};

const clean = (params) =>
  Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== "" && v !== null));

// ---------- Tin tức / Sự kiện (UC-07) ----------
/**
 * @param {{ status?: string; mine?: boolean; centerId?: string; cursor?: string; limit?: number }} [params]
 */
export async function listNews({ status, mine, centerId, cursor, limit = 20 } = {}) {
  const { data } = await http.get("/api/content/news", {
    params: clean({ status, mine: mine ? "true" : undefined, centerId, cursor, limit }),
  });
  return data; // { items, nextCursor }
}

/** Retry cùng `key` trả lại đúng bài đã tạo (server khử trùng theo tác giả + key). */
export async function createNews(payload, key = newIdempotencyKey()) {
  const { data } = await http.post("/api/content/news", payload, {
    headers: { "Idempotency-Key": key },
  });
  return data;
}

export async function updateNews(newsId, payload, key = newIdempotencyKey()) {
  const { data } = await http.patch(`/api/content/news/${encodeURIComponent(newsId)}`, payload, {
    headers: { "Idempotency-Key": key },
  });
  return data;
}

/** super_admin: duyệt (PUBLISHED) / từ chối (REJECTED + reason) / lưu trữ (ARCHIVED). */
export async function publishNews(newsId, { status, reason }, key = newIdempotencyKey()) {
  const body = { status };
  if (reason && reason.trim()) body.reason = reason.trim();
  const { data } = await http.put(
    `/api/content/news/${encodeURIComponent(newsId)}/publication`,
    body,
    { headers: { "Idempotency-Key": key } },
  );
  return data;
}

// ---------- Đánh giá & Khiếu nại (UC-08) ----------
export async function listCenterReviews(centerId, { limit = 10, cursor } = {}) {
  const { data } = await http.get(
    `/api/content/centers/${encodeURIComponent(centerId)}/reviews`,
    { params: clean({ limit, cursor }) },
  );
  return data; // { items, nextCursor, averageStars, totalReviews }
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

/** super_admin: hàng đợi báo cáo (mặc định PENDING), kèm bản sao đánh giá. */
export async function listReviewReports({ status = "PENDING", cursor, limit = 20 } = {}) {
  const { data } = await http.get("/api/content/reviews/reports", {
    params: clean({ status, cursor, limit }),
  });
  return data;
}

/** super_admin: danh sách đánh giá theo trạng thái (vd. HIDDEN để khôi phục). */
export async function listAllReviews({ status, centerId, cursor, limit = 20 } = {}) {
  const { data } = await http.get("/api/content/reviews", {
    params: clean({ status, centerId, cursor, limit }),
  });
  return data;
}

/** center_manager / super_admin: phản hồi công khai đánh giá. */
export async function replyReview(reviewId, reply, key = newIdempotencyKey()) {
  const { data } = await http.put(
    `/api/content/reviews/${encodeURIComponent(reviewId)}/reply`,
    { reply: reply.trim() },
    { headers: { "Idempotency-Key": key } },
  );
  return data;
}

/** super_admin: ẩn (HIDDEN) hoặc khôi phục/bác báo cáo (PUBLISHED), luôn kèm lý do. */
export async function moderateReview(reviewId, { status, reason }, key = newIdempotencyKey()) {
  const { data } = await http.put(
    `/api/content/reviews/${encodeURIComponent(reviewId)}/moderation`,
    { status, reason: reason.trim() },
    { headers: { "Idempotency-Key": key } },
  );
  return data;
}

/** Chuyển lỗi HTTP thành thông báo tiếng Việt, không lộ chi tiết nội bộ. */
export function describeContentError(error, fallback = "Có lỗi xảy ra, vui lòng thử lại.") {
  const status = error?.response?.status;
  const message = error?.response?.data?.message;
  const text = typeof message === "string" && message ? message : null;
  if (status === 401) return "Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.";
  if (status === 403) return text || "Bạn không có quyền thực hiện thao tác này.";
  if (status === 404) return "Nội dung không còn tồn tại.";
  if (status === 409) return text || "Trạng thái đã thay đổi, vui lòng tải lại danh sách.";
  if (status === 429) return "Thao tác quá nhanh, vui lòng thử lại sau ít phút.";
  if (status === 503) return "Hệ thống đang bận, vui lòng thử lại sau.";
  if (status === 400) return Array.isArray(message) ? message.join("; ") : text || fallback;
  return fallback;
}

export const safeExternalUrl = (url) =>
  typeof url === "string" && /^https?:\/\//i.test(url) ? url : null;
