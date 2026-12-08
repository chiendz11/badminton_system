import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  CheckCheck,
  X,
} from "lucide-react";
import {
  announceNotificationsChanged,
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATIONS_CHANGED_EVENT,
} from "../api/notifications.js";
import { priorityMeta, timeAgo } from "../notifications/notificationFormat.js";
import { useNotificationStream } from "../notifications/useNotificationStream.js";

export const UNREAD_POLL_MS = 120_000;
export const TOAST_MS = 6_000;
export const URGENT_TOAST_MS = 15_000;
const PREVIEW_LIMIT = 5;

const hasToken = () => Boolean(window.__BADMINTON_SESSION__?.accessToken);

export default function NotificationBell({ enabled = true }) {
  const navigate = useNavigate();
  const [counts, setCounts] = useState({
    unreadCount: 0,
    urgentUnreadCount: 0,
  });
  const [open, setOpen] = useState(false);
  const [previewItems, setPreviewItems] = useState([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  const containerRef = useRef(null);

  const refreshCounts = useCallback(async () => {
    if (!enabled || !hasToken()) return;
    if (document.visibilityState === "hidden") return;
    try {
      const next = await getUnreadCount();
      setCounts({
        unreadCount: next?.unreadCount ?? 0,
        urgentUnreadCount: next?.urgentUnreadCount ?? 0,
      });
    } catch {
      // Keep last known count on transient poll errors.
    }
  }, [enabled]);

  const loadPreview = useCallback(async () => {
    if (!enabled || !hasToken()) return;
    setLoadingPreview(true);
    try {
      const page = await listNotifications({ limit: PREVIEW_LIMIT });
      setPreviewItems(Array.isArray(page?.items) ? page.items : []);
    } catch {
      // Keep current list on failure.
    } finally {
      setLoadingPreview(false);
    }
  }, [enabled]);

  const dismissToast = useCallback(() => {
    clearTimeout(toastTimer.current);
    setToast(null);
  }, []);

  const { connected } = useNotificationStream({
    enabled,
    onCreated: ({ notification, unreadCount, urgentUnreadCount }) => {
      setCounts({ unreadCount, urgentUnreadCount });
      setPreviewItems((prev) =>
        [notification, ...prev.filter((item) => item.id !== notification.id)].slice(
          0,
          PREVIEW_LIMIT,
        ),
      );
      clearTimeout(toastTimer.current);
      setToast(notification);
      toastTimer.current = setTimeout(
        () => setToast(null),
        notification.priority === "URGENT" ? URGENT_TOAST_MS : TOAST_MS,
      );
    },
    onReadState: ({ unreadCount, urgentUnreadCount, all, notificationIds }) => {
      setCounts({ unreadCount, urgentUnreadCount });
      setPreviewItems((prev) =>
        prev.map((item) => {
          if (all || notificationIds?.includes(item.id)) {
            return { ...item, readAt: item.readAt || new Date().toISOString() };
          }
          return item;
        }),
      );
    },
    onDeleted: ({ ids }) => {
      setPreviewItems((prev) => prev.filter((item) => !ids.includes(item.id)));
      setToast((current) => {
        if (!current || !ids.includes(current.id)) return current;
        clearTimeout(toastTimer.current);
        return null;
      });
    },
  });

  useEffect(() => () => clearTimeout(toastTimer.current), []);

  useEffect(() => {
    if (!enabled) {
      setCounts({ unreadCount: 0, urgentUnreadCount: 0 });
      setPreviewItems([]);
      setOpen(false);
      setToast(null);
      return undefined;
    }
    void refreshCounts();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshCounts);
    return () =>
      window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshCounts);
  }, [enabled, refreshCounts]);

  useEffect(() => {
    if (!enabled || connected) return undefined;
    const timer = setInterval(() => void refreshCounts(), UNREAD_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshCounts();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, connected, refreshCounts]);

  useEffect(() => {
    if (!open) return undefined;
    void loadPreview();
    const onPointerDown = (event) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, loadPreview]);

  const handleMarkAllRead = async () => {
    if (markingAll) return;
    setMarkingAll(true);
    try {
      await markAllNotificationsRead();
      const now = new Date().toISOString();
      setCounts({ unreadCount: 0, urgentUnreadCount: 0 });
      setPreviewItems((prev) =>
        prev.map((item) => ({ ...item, readAt: item.readAt || now })),
      );
      announceNotificationsChanged();
    } finally {
      setMarkingAll(false);
    }
  };

  const handleItemClick = async (item) => {
    setOpen(false);
    if (!item.readAt) {
      try {
        await markNotificationRead(item.id);
        setCounts((prev) => ({
          unreadCount: Math.max(0, prev.unreadCount - 1),
          urgentUnreadCount:
            item.priority === "URGENT"
              ? Math.max(0, prev.urgentUnreadCount - 1)
              : prev.urgentUnreadCount,
        }));
        announceNotificationsChanged();
      } catch {
        // Still navigate to notification center.
      }
    }
    navigate("/notifications");
  };

  const { unreadCount, urgentUnreadCount } = counts;
  const badgeText = unreadCount > 99 ? "99+" : String(unreadCount);
  const bellLabel =
    unreadCount > 0 ? `Thông báo, ${unreadCount} chưa đọc` : "Thông báo";
  const isUrgentToast = toast?.priority === "URGENT";

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-label={bellLabel}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={bellLabel}
        className={`relative flex items-center justify-center w-9 h-9 rounded-xl border transition-colors cursor-pointer ${
          open
            ? "bg-emerald-50 border-emerald-200 text-emerald-700"
            : "bg-slate-50 border-slate-200/80 text-slate-600 hover:text-emerald-700 hover:bg-emerald-50/70"
        }`}
      >
        <Bell size={18} aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            data-testid="admin-notification-badge"
            className={`absolute -top-1.5 -right-1.5 min-w-[19px] h-[19px] px-1 rounded-full text-[11px] font-bold leading-[19px] text-center shadow-sm border border-white ${
              urgentUnreadCount > 0
                ? "bg-rose-600 text-white"
                : "bg-emerald-600 text-white"
            }`}
          >
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Xem nhanh thông báo"
          className="absolute right-0 mt-2.5 w-[380px] max-w-[calc(100vw-2rem)] rounded-2xl border border-slate-200 bg-white shadow-2xl z-50 overflow-hidden"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100 bg-slate-50/70">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Thông báo
              </h2>
              <p className="text-xs text-slate-500">
                {unreadCount > 0
                  ? `${unreadCount} chưa đọc`
                  : "Đã đọc tất cả"}
                {urgentUnreadCount > 0
                  ? ` · ${urgentUnreadCount} khẩn cấp`
                  : ""}
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                disabled={markingAll}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 cursor-pointer"
              >
                <CheckCheck size={14} aria-hidden="true" />
                <span>Đọc tất cả</span>
              </button>
            )}
          </div>

          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
            {loadingPreview && previewItems.length === 0 ? (
              <div className="p-4 space-y-3" aria-busy="true">
                <div className="h-12 rounded-xl bg-slate-100 animate-pulse" />
                <div className="h-12 rounded-xl bg-slate-100 animate-pulse" />
              </div>
            ) : previewItems.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <Bell
                  size={24}
                  className="mx-auto text-slate-300 mb-2"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-slate-600">
                  Chưa có thông báo nào
                </p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Các cảnh báo và cập nhật hệ thống sẽ xuất hiện tại đây.
                </p>
              </div>
            ) : (
              previewItems.map((item) => {
                const meta = priorityMeta(item.priority);
                const unread = !item.readAt;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void handleItemClick(item)}
                    className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors flex items-start gap-3 cursor-pointer ${
                      unread ? "bg-emerald-50/40" : "bg-white"
                    }`}
                  >
                    <span
                      className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${
                        unread ? meta.dotClass : "bg-slate-200"
                      }`}
                      aria-hidden="true"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold border ${meta.pillClass}`}
                        >
                          {meta.label}
                        </span>
                        <span className="text-[11px] text-slate-400 shrink-0">
                          {timeAgo(item.createdAt)}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-slate-900 mt-1 truncate">
                        {item.title}
                      </p>
                      <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">
                        {item.message}
                      </p>
                    </div>
                  </button>
                );
              })
            )}
          </div>

          <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/70">
            <Link
              to="/notifications"
              onClick={() => setOpen(false)}
              className="flex items-center justify-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 py-1"
            >
              <span>Mở Trung tâm thông báo</span>
              <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}

      {toast &&
        createPortal(
          <div
            role="status"
            aria-live={isUrgentToast ? "assertive" : "polite"}
            data-testid="admin-notification-toast"
            className={`fixed top-16 right-6 z-[9970] w-[360px] max-w-[calc(100vw-2rem)] rounded-2xl border bg-white p-4 shadow-2xl border-l-4 ${
              isUrgentToast
                ? "border-rose-200 border-l-rose-600"
                : "border-emerald-200 border-l-emerald-600"
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  isUrgentToast
                    ? "bg-rose-50 text-rose-600"
                    : "bg-emerald-50 text-emerald-600"
                }`}
              >
                {isUrgentToast ? (
                  <AlertTriangle size={18} aria-hidden="true" />
                ) : (
                  <Bell size={18} aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-[11px] font-bold uppercase tracking-wide ${
                      isUrgentToast ? "text-rose-700" : "text-emerald-700"
                    }`}
                  >
                    {isUrgentToast ? "Cảnh báo khẩn" : "Thông báo mới"}
                  </span>
                  <button
                    type="button"
                    onClick={dismissToast}
                    aria-label="Đóng thông báo"
                    className="text-slate-400 hover:text-slate-700 p-0.5 rounded cursor-pointer"
                  >
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
                <Link
                  to="/notifications"
                  onClick={dismissToast}
                  className="block mt-1 group"
                >
                  <p className="text-sm font-semibold text-slate-900 group-hover:text-emerald-700 truncate">
                    {toast.title}
                  </p>
                  <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">
                    {toast.message}
                  </p>
                </Link>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
