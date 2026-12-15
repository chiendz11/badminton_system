import { NEWS_STATUS_LABELS } from "../api/content.api.js";

const STATUS_STYLE = {
  DRAFT: "bg-gray-100 text-gray-700",
  PENDING_REVIEW: "bg-amber-100 text-amber-800",
  PUBLISHED: "bg-emerald-100 text-emerald-800",
  REJECTED: "bg-red-100 text-red-800",
  ARCHIVED: "bg-slate-200 text-slate-700",
};

export function StatusBadge({ status }) {
  return (
    <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_STYLE[status] || STATUS_STYLE.DRAFT}`}>
      {NEWS_STATUS_LABELS[status] || status}
    </span>
  );
}

const NOTICE_STYLE = {
  ok: "bg-emerald-50 text-emerald-800 border-emerald-200",
  error: "bg-red-50 text-red-800 border-red-200",
  info: "bg-blue-50 text-blue-800 border-blue-200",
};

export function Notice({ kind = "info", children }) {
  if (!children) return null;
  return (
    <div role={kind === "error" ? "alert" : "status"} className={`mb-3 rounded-lg border px-3 py-2 text-sm ${NOTICE_STYLE[kind]}`}>
      {children}
    </div>
  );
}

export function Stars({ value }) {
  const n = Math.round(value);
  return (
    <span className="text-amber-500 tracking-widest" role="img" aria-label={`${value} trên 5 sao`}>
      {"★".repeat(n)}
      {"☆".repeat(5 - n)}
    </span>
  );
}

export const formatDateTime = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("vi-VN");
};

export const PAGE_CLASS = "mx-auto max-w-5xl p-6";
export const CARD_CLASS = "mb-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm";
export const INPUT_CLASS = "w-full rounded-lg border border-gray-300 px-3 py-2";
export const BTN_PRIMARY = "rounded-lg bg-emerald-600 px-4 py-2 font-medium text-white hover:bg-emerald-700 disabled:opacity-60 disabled:cursor-not-allowed";
export const BTN_DANGER = "rounded-lg bg-red-600 px-4 py-2 font-medium text-white hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed";
export const BTN_GHOST = "rounded-lg border border-gray-300 px-4 py-2 font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60";
