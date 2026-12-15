import React, { useCallback, useContext, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Header from "../../../shared/ui/Header.jsx";
import LoginRequired from "../../../shared/ui/LoginRequired.jsx";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { apiErrorMessage, apiErrorStatus } from "../../../shared/api/errors.js";
import {
  announceNotificationsChanged,
  getUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATIONS_CHANGED_EVENT,
} from "../../../shared/api/notifications.js";
import { deleteNotification, deleteReadNotifications } from "../api/deleteNotifications.js";
import { useNotificationStream } from "../../../shared/notifications/useNotificationStream.js";
import { notificationPath as targetPath } from "../../../shared/notifications/notificationLinks.js";
import { notificationStyle, timeAgo } from "../ui/notificationTypes.js";
import AppIcon from "../../../shared/ui/AppIcon.tsx";

// Server order: newest first, ties by id. Used to put rows back after a failed delete.
function byNewest(a, b) {
  const diff = new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  return diff || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
}
function restoreRows(prev, rows) {
  const known = new Set(prev.map((n) => n.id));
  const missing = rows.filter((n) => !known.has(n.id));
  return missing.length ? [...prev, ...missing].sort(byNewest) : prev;
}

// Unread URGENT cannot be deleted (server answers 409 URGENT_UNREAD): it has to be read first.
const deletable = (n) => n.isRead || n.priority !== "URGENT";

export default function Notifications() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, loading: sessionLoading } = useContext(SessionContext) || {};
  const userId = user?.userId;

  const [filter, setFilter] = useState("all");
  const [items, setItems] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [notice, setNotice] = useState("");
  const [counts, setCounts] = useState({ unreadCount: 0, urgentUnreadCount: 0 });
  const [confirmingBulk, setConfirmingBulk] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const cancelRef = useRef(null);
  const seq = useRef(0);
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const wasConnected = useRef(false);

  // New notifications go on top without a reload (both tabs: a new one is unread).
  const { status } = useNotificationStream({
    enabled: Boolean(userId),
    onCreated: ({ notification, unreadCount, urgentUnreadCount }) => {
      setCounts({ unreadCount, urgentUnreadCount });
      setItems((prev) => (prev.some((n) => n.id === notification.id) ? prev : [notification, ...prev]));
    },
    // Another tab or device read some rows (notificationIds) or everything (all, or nothing left unread):
    // mark exactly those rows read here, or drop them from the "Chưa đọc" list.
    onReadState: ({ unreadCount, urgentUnreadCount, notificationIds, all }) => {
      setCounts({ unreadCount, urgentUnreadCount });
      const everything = all === true || unreadCount === 0;
      if (!everything && !notificationIds) return;
      const ids = new Set(notificationIds ?? []);
      const hit = (n) => !n.isRead && (everything || ids.has(String(n.id).toLowerCase()));
      const now = new Date().toISOString();
      const unreadOnly = filterRef.current === "unread";
      setItems((prev) => {
        if (!prev.some(hit)) return prev;
        return unreadOnly
          ? prev.filter((n) => !hit(n))
          : prev.map((n) => (hit(n) ? { ...n, isRead: true, readAt: n.readAt ?? now } : n));
      });
      if (unreadOnly && everything) setNextCursor(null);
    },
    // Deleted in another tab or device.
    onDeleted: ({ ids }) => {
      const gone = new Set(ids);
      setItems((prev) => (prev.some((n) => gone.has(n.id)) ? prev.filter((n) => !gone.has(n.id)) : prev));
    },
  });

  // Unread total for the "Chưa đọc" tab: fetched on open and after every local change
  // (announced by this page or the bell), pushed over the socket otherwise.
  const refreshCounts = useCallback(async () => {
    try {
      setCounts(await getUnreadCount());
    } catch {
      // Keep the last known value.
    }
  }, []);

  useEffect(() => {
    if (sessionLoading || !userId) return undefined;
    void refreshCounts();
    window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshCounts);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, refreshCounts);
  }, [refreshCounts, sessionLoading, userId]);

  useEffect(() => {
    if (confirmingBulk) cancelRef.current?.focus();
  }, [confirmingBulk]);

  const goBack = () => {
    // "default" is the first entry of this tab's history: nothing to go back to inside the app.
    if (location.key === "default") navigate("/");
    else navigate(-1);
  };

  // `quiet` reloads the first page in place (no skeleton, a failure keeps what is shown).
  const load = useCallback(
    async (cursor, { quiet = false } = {}) => {
      const current = ++seq.current;
      if (cursor) setLoadingMore(true);
      else if (!quiet) {
        setLoading(true);
        setError("");
      }
      try {
        const page = await listNotifications({ unread: filter === "unread", cursor });
        if (current !== seq.current) return;
        setItems((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setNextCursor(page.nextCursor);
      } catch (err) {
        if (current !== seq.current) return;
        if (cursor) setActionError(apiErrorMessage(err));
        else if (!quiet) {
          setItems([]);
          setError(apiErrorMessage(err, "Không tải được thông báo."));
        }
      } finally {
        if (current === seq.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [filter],
  );

  useEffect(() => {
    if (sessionLoading || !userId) return;
    void load();
  }, [load, sessionLoading, userId]);

  // After a reconnect, catch up on whatever arrived while the socket was down.
  useEffect(() => {
    if (status !== "connected") return;
    if (!wasConnected.current) {
      wasConnected.current = true;
      return;
    }
    listNotifications({ unread: filterRef.current === "unread" })
      .then((page) =>
        setItems((prev) => {
          const known = new Set(prev.map((n) => n.id));
          const fresh = page.items.filter((n) => !known.has(n.id));
          return fresh.length ? [...fresh, ...prev] : prev;
        }),
      )
      .catch(() => {});
  }, [status]);

  const openNotification = async (notification) => {
    setActionError("");
    if (!notification.isRead) {
      try {
        await markNotificationRead(notification.id);
        setItems((prev) =>
          prev.map((n) =>
            n.id === notification.id ? { ...n, isRead: true, readAt: new Date().toISOString() } : n,
          ),
        );
        announceNotificationsChanged();
      } catch (err) {
        setActionError(apiErrorMessage(err, "Không đánh dấu được thông báo đã đọc."));
        return;
      }
    }
    const path = targetPath(notification);
    if (path) navigate(path);
  };

  // Optimistic: the row leaves at once and comes back with an error if the server refuses.
  const removeOne = async (notification) => {
    setActionError("");
    setNotice("");
    setItems((prev) => prev.filter((n) => n.id !== notification.id));
    try {
      await deleteNotification(notification.id);
    } catch (err) {
      // 404: already gone (deleted in another tab), which is what the user wanted.
      if (apiErrorStatus(err) !== 404) {
        setItems((prev) => restoreRows(prev, [notification]));
        setActionError(apiErrorMessage(err, "Không xoá được thông báo."));
        return;
      }
    }
    announceNotificationsChanged();
  };

  const removeRead = async () => {
    setConfirmingBulk(false);
    setActionError("");
    setNotice("");
    setBulkDeleting(true);
    const removed = itemsRef.current.filter((n) => n.isRead);
    if (removed.length) setItems((prev) => prev.filter((n) => !n.isRead));
    try {
      const { deletedCount } = await deleteReadNotifications();
      setNotice(
        deletedCount > 0 ? `Đã xoá ${deletedCount} thông báo đã đọc.` : "Không có thông báo đã đọc nào để xoá.",
      );
      announceNotificationsChanged();
      // The old cursor may point past rows that no longer exist: start again from the first page.
      void load(undefined, { quiet: true });
    } catch (err) {
      setItems((prev) => restoreRows(prev, removed));
      setActionError(apiErrorMessage(err, "Không xoá được các thông báo đã đọc."));
    } finally {
      setBulkDeleting(false);
    }
  };

  const markAll = async () => {
    setActionError("");
    try {
      await markAllNotificationsRead();
      setItems((prev) => (filter === "unread" ? [] : prev.map((n) => ({ ...n, isRead: true }))));
      if (filter === "unread") setNextCursor(null);
      announceNotificationsChanged();
    } catch (err) {
      setActionError(apiErrorMessage(err, "Không đánh dấu được tất cả thông báo."));
    }
  };

  if (!sessionLoading && !userId) {
    return (
      <>
        <Header />
        <main className="container mx-auto px-4 pt-28 pb-10 max-w-3xl">
          <LoginRequired message="Đăng nhập để xem thông báo của bạn." />
        </main>
      </>
    );
  }

  const hasUnread = items.some((n) => !n.isRead);

  return (
    <div className="min-h-screen bg-slate-100">
      <Header />
      <main className="container mx-auto px-4 pt-28 pb-10 max-w-3xl">
        <button
          type="button"
          onClick={goBack}
          className="mb-3 inline-flex items-center gap-1.5 text-sm font-semibold text-teal-800 hover:underline"
        >
          <AppIcon className="arrow-left" aria-hidden="true" />
          Quay lại
        </button>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl md:text-3xl font-black text-gray-800">Thông báo</h1>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={markAll}
              className={`text-sm font-bold ${hasUnread ? "text-green-700 hover:underline" : "text-gray-400"}`}
            >
              Đánh dấu tất cả đã đọc
            </button>
            <button
              type="button"
              onClick={() => setConfirmingBulk(true)}
              disabled={bulkDeleting}
              className="text-sm font-bold text-red-700 hover:underline disabled:text-gray-400 disabled:no-underline"
            >
              {bulkDeleting ? "Đang xoá..." : "Xoá các thông báo đã đọc"}
            </button>
          </div>
        </div>

        {confirmingBulk && (
          <div
            role="alertdialog"
            aria-labelledby="delete-read-title"
            aria-describedby="delete-read-desc"
            onKeyDown={(e) => {
              if (e.key === "Escape") setConfirmingBulk(false);
            }}
            className="mb-4 bg-white border border-red-200 rounded-xl p-4 shadow"
          >
            <h2 id="delete-read-title" className="text-base font-bold text-gray-900 mb-1">
              Xoá các thông báo đã đọc?
            </h2>
            <p id="delete-read-desc" className="text-sm text-gray-600 mb-3">
              Mọi thông báo bạn đã đọc sẽ bị xoá và không khôi phục được. Thông báo chưa đọc được giữ lại.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                ref={cancelRef}
                onClick={() => setConfirmingBulk(false)}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-gray-700 hover:bg-gray-100"
              >
                Huỷ
              </button>
              <button
                type="button"
                onClick={removeRead}
                className="px-4 py-2 rounded-lg text-sm font-bold bg-red-600 text-white hover:bg-red-700"
              >
                Xoá
              </button>
            </div>
          </div>
        )}

        <div className="bg-white p-2 shadow rounded-xl flex gap-2 mb-6" role="tablist">
          {[
            ["all", "Tất cả"],
            ["unread", "Chưa đọc"],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={filter === key}
              onClick={() => setFilter(key)}
              className={`flex-1 py-2 rounded-lg text-sm font-bold uppercase ${
                filter === key ? "bg-teal-800 text-white" : "text-gray-500 hover:bg-gray-100"
              }`}
            >
              {label}
              {key === "unread" && counts.unreadCount > 0 && (
                <span
                  data-testid="unread-tab-count"
                  className={`ml-2 px-2 py-0.5 rounded-full text-xs font-extrabold ${
                    filter === key ? "bg-white text-red-600" : "bg-red-100 text-red-600"
                  }`}
                >
                  {counts.unreadCount > 99 ? "99+" : counts.unreadCount}
                </span>
              )}
            </button>
          ))}
        </div>

        {notice && (
          <p role="status" className="mb-4 text-sm text-green-800 bg-green-50 border border-green-100 rounded-lg p-3">
            {notice}
          </p>
        )}

        {actionError && (
          <p role="alert" className="mb-4 text-sm text-red-700 bg-red-50 border border-red-100 rounded-lg p-3">
            {actionError}
          </p>
        )}

        {loading ? (
          <div className="space-y-3" aria-busy="true">
            {[1, 2, 3].map((i) => (
              <div key={i} className="bg-white rounded-2xl h-20 animate-pulse"></div>
            ))}
          </div>
        ) : error ? (
          <div role="alert" className="text-center py-12 bg-white rounded-xl">
            <p className="text-red-600 mb-3">{error}</p>
            <button type="button" onClick={() => load()} className="bg-green-600 text-white font-bold px-4 py-2 rounded-lg">
              Thử lại
            </button>
          </div>
        ) : items.length === 0 ? (
          <div className="text-center py-16 text-gray-500">
            <AppIcon className="check-circle text-4xl text-gray-300 mb-3" aria-hidden="true" />
            <p>{filter === "unread" ? "Bạn đã đọc hết thông báo." : "Chưa có thông báo nào."}</p>
          </div>
        ) : (
          <ul className="list-none pl-0 space-y-3">
            {items.map((notification) => {
              const style = notificationStyle(notification.type);
              const urgent = notification.priority === "URGENT";
              return (
                <li
                  key={notification.id}
                  className={`flex items-stretch bg-white rounded-2xl overflow-hidden border-l-[6px] ${
                    urgent ? "border-red-600" : style.border
                  } ${notification.isRead ? "opacity-75" : "shadow-md"}`}
                >
                  <button
                    type="button"
                    onClick={() => openNotification(notification)}
                    className="flex-1 min-w-0 text-left flex items-stretch"
                  >
                    <span className={`w-14 flex-shrink-0 flex items-center justify-center text-white ${urgent ? "bg-red-600" : style.bg}`}>
                      <AppIcon className={`${style.icon} text-xl`} aria-hidden="true" />
                    </span>
                    <span className="flex-1 p-4 min-w-0">
                      <span className="flex justify-between items-start gap-2 mb-1">
                        <span className={`font-bold ${notification.isRead ? "text-gray-600" : "text-gray-900"}`}>
                          {notification.title || style.title}
                        </span>
                        <span className="text-[11px] text-gray-400 whitespace-nowrap">{timeAgo(notification.createdAt)}</span>
                      </span>
                      <span className="block text-sm text-gray-600 break-words">{notification.message}</span>
                      {urgent && <span className="inline-block mt-1 text-xs font-bold text-red-600">KHẨN</span>}
                    </span>
                    {!notification.isRead && (
                      <span className="self-start m-3 w-3 h-3 bg-red-500 rounded-full" aria-label="Chưa đọc"></span>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label="Xoá thông báo"
                    title={deletable(notification) ? "Xoá thông báo" : "Mở đọc thông báo khẩn trước khi xoá"}
                    disabled={!deletable(notification)}
                    onClick={() => removeOne(notification)}
                    className="w-11 flex-shrink-0 flex items-center justify-center text-gray-400 hover:text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-gray-400 disabled:cursor-not-allowed"
                  >
                    <AppIcon className="trash-can" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {!loading && nextCursor && (
          <div className="text-center mt-6">
            <button
              type="button"
              disabled={loadingMore}
              onClick={() => load(nextCursor)}
              className="px-5 py-2 rounded-full border border-teal-700 text-teal-800 font-semibold disabled:opacity-60"
            >
              {loadingMore ? "Đang tải..." : "Xem thêm"}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
