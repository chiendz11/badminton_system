// Gateway errors arrive as {statusCode,message,requestId} or the shared
// envelope {code,message,requestId}. Booking Core already writes Vietnamese
// messages, so they are shown as-is; only transport failures get a fallback.
export function apiErrorStatus(error) {
  return error?.response?.status ?? null;
}

export function apiErrorMessage(error, fallback = "Có lỗi xảy ra, vui lòng thử lại.") {
  const status = apiErrorStatus(error);
  const data = error?.response?.data;
  const message = Array.isArray(data?.message) ? data.message.join(", ") : data?.message;
  if (typeof message === "string" && message.trim()) return message;
  if (status === 401) return "Vui lòng đăng nhập để tiếp tục.";
  if (status === 403) return "Bạn không có quyền thực hiện thao tác này.";
  if (status === 404) return "Không tìm thấy dữ liệu.";
  if (status === 429) return "Bạn thao tác quá nhanh, vui lòng thử lại sau.";
  if (status === 503) return "Dịch vụ đang tạm thời không sẵn sàng.";
  if (!error?.response) return "Không kết nối được máy chủ. Kiểm tra mạng và thử lại.";
  return fallback;
}

export function newIdempotencyKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
