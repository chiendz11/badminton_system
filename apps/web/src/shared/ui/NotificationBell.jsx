import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import {
  getUnreadCount,
  NOTIFICATIONS_CHANGED_EVENT,
} from "../api/notifications.js";
import { useNotificationStream } from "../notifications/useNotificationStream.js";
import { isOpenConversation } from "../notifications/notificationLinks.js";
import AppIcon from "./AppIcon.tsx";

// Fallback only: polled while the realtime socket is not connected.
export const UNREAD_POLL_MS = 120_000;
export const TOAST_MS = 6_000;
export const URGENT_TOAST_MS = 15_000;

const hasToken = () => Boolean(window.__BADMINTON_SESSION__?.accessToken);

// D9: realtime first. The badge follows notification.created / read-state
// pushed over /notifications; GET unread-count runs once on mount and then
// every 2 minutes only while the socket is down.
export default function NotificationBell({ enabled, onNavigate }) {
  const [counts, setCounts] = useState({ unreadCount: 0, urgentUnreadCount: 0 });
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);
  const { pathname } = useLocation();

  const refresh = useCallback(async () => {
    if (!enabled || !hasToken() || document.visibilityState === "hidden") return;
    try {
      setCounts(await getUnreadCount());
    } catch {
      // Keep the last known value; a failed poll must not flash a fake badge.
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
      // The chat already shows a message of the conversation on screen: list and badge only, no toast.
      if (isOpenConversation(notification, pathname)) return;
      clearTimeout(toastTimer.current);
      setToast(notification);
      toastTimer.current = setTimeout(
        () => setToast(null),
        notification.priority === "URGENT" ? URGENT_TOAST_MS : TOAST_MS,
      );
    },
    onReadState: ({ unreadCount, urgentUnreadCount }) => setCounts({ unreadCount, urgentUnreadCount }),
    // A notification deleted elsewhere must not stay on screen as a toast; the totals follow via read-state.
    onDeleted: ({ ids }) => {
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
      setToast(null);
      return undefined;
    }
    void refresh();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refresh);
  }, [enabled, refresh]);

  useEffect(() => {
    if (!enabled || connected) return undefined;
    const timer = setInterval(() => void refresh(), UNREAD_POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [enabled, connected, refresh]);

  const { unreadCount, urgentUnreadCount } = counts;
  const label =
    unreadCount > 0 ? `Thông báo, ${unreadCount} chưa đọc` : "Thông báo";
  const urgentToast = toast?.priority === "URGENT";

  return (
    <>
      <Link
        to="/notifications"
        onClick={onNavigate}
        aria-label={label}
        title={label}
        className="relative text-white hover:text-yellow-300 transition-colors px-2 py-2 flex items-center"
      >
        <AppIcon className="bell text-xl" aria-hidden="true" />
        {unreadCount > 0 && (
          <span
            data-testid="notification-badge"
            className={`absolute -top-0.5 -right-1 min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-bold leading-[18px] text-center border border-white ${
              urgentUnreadCount > 0 ? "bg-red-600 text-white" : "bg-yellow-400 text-gray-900"
            }`}
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </Link>
      {/* Portalled to <body>: inside ul.header-links the header's link rules (white text, padding) would apply. */}
      {toast &&
        createPortal(
          <div
            data-testid="notification-toast"
            role={urgentToast ? "alert" : "status"}
            aria-live={urgentToast ? "assertive" : "polite"}
            className={`fixed top-20 right-4 z-[60] w-80 max-w-[calc(100vw-2rem)] rounded-xl shadow-lg flex items-start gap-3 p-3 text-left ${
              urgentToast ? "bg-red-600 text-white border-2 border-red-800" : "bg-white text-gray-800 border border-gray-200"
            }`}
          >
            <AppIcon
              className={`${urgentToast ? "triangle-exclamation" : "bell"} mt-1 ${urgentToast ? "" : "text-teal-700"}`}
              aria-hidden="true"
             />
            <Link
              to="/notifications"
              onClick={() => {
                dismissToast();
                onNavigate?.();
              }}
              className={`flex-1 min-w-0 no-underline ${urgentToast ? "text-white" : "text-gray-800"}`}
            >
              {urgentToast && <span className="block text-[11px] font-black tracking-wide">KHẨN</span>}
              <span className="block font-bold truncate">{toast.title || "Thông báo mới"}</span>
              <span className={`block text-sm line-clamp-2 ${urgentToast ? "text-red-50" : "text-gray-600"}`}>
                {toast.message}
              </span>
            </Link>
            <button
              type="button"
              onClick={dismissToast}
              aria-label="Đóng thông báo"
              className={`px-1 ${urgentToast ? "text-white hover:text-red-100" : "text-gray-400 hover:text-gray-600"}`}
            >
              <AppIcon className="xmark" aria-hidden="true" />
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
