/** Formatting and presentation helpers for Admin notifications. */

const PRIORITY_META = {
  URGENT: {
    label: "KHẨN CẤP",
    pillClass: "bg-rose-100 text-rose-800 border-rose-200",
    dotClass: "bg-rose-500",
    accentBorder: "border-l-rose-500",
  },
  HIGH: {
    label: "QUAN TRỌNG",
    pillClass: "bg-amber-100 text-amber-800 border-amber-200",
    dotClass: "bg-amber-500",
    accentBorder: "border-l-amber-500",
  },
  NORMAL: {
    label: "THÔNG THƯỜNG",
    pillClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    dotClass: "bg-emerald-500",
    accentBorder: "border-l-emerald-500",
  },
};

export function priorityMeta(priority) {
  return PRIORITY_META[priority] || PRIORITY_META.NORMAL;
}

export function timeAgo(iso, now = Date.now()) {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const seconds = Math.floor((now - ts) / 1000);
  if (seconds < 60) return "Vừa xong";
  const units = [
    [31536000, "năm"],
    [2592000, "tháng"],
    [86400, "ngày"],
    [3600, "giờ"],
    [60, "phút"],
  ];
  for (const [size, label] of units) {
    if (seconds >= size) return `${Math.floor(seconds / size)} ${label} trước`;
  }
  return "Vừa xong";
}

export function formatDateTime(iso) {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  try {
    return new Intl.DateTimeFormat("vi-VN", {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: "Asia/Ho_Chi_Minh",
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString();
  }
}

export function todayInHcm() {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Ho_Chi_Minh",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function createDraftKey() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `draft-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

export function formatApiError(error, fallbackMessage) {
  const status = error?.response?.status;
  const serverMessage = error?.response?.data?.message;
  if (status === 403) {
    return serverMessage || "Bạn không có quyền thực hiện thao tác này.";
  }
  if (status === 404) {
    return serverMessage || "Không tìm thấy cơ sở hoặc đối tượng yêu cầu.";
  }
  if (status === 501) {
    return (
      serverMessage ||
      "Dịch vụ thông báo chưa được cấu hình M2M đầy đủ để thực hiện chiến dịch này."
    );
  }
  if (status === 503) {
    return (
      serverMessage ||
      "Hàng đợi hoặc dịch vụ liên kết đang tạm gián đoạn, vui lòng thử lại."
    );
  }
  return serverMessage || fallbackMessage;
}
