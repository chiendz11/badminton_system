import { io } from "socket.io-client";
import { refreshSession } from "../api/auth.js";

// Socket.IO namespace /notifications on path /notification-socket
// (contracts/sockets/notification-event.schema.json). Push only: after the
// handshake the client never emits. One socket per tab, shared by every
// subscriber (header bell, /notifications page) through ref-counting.

export const NOTIFICATION_SOCKET_PATH = "/notification-socket";
export const NOTIFICATION_NAMESPACE = "/notifications";
export const SERVER_EVENTS = ["notification.created", "notification.read-state", "notification.deleted", "error"];
export const REFRESH_COOLDOWN_MS = 30_000;

export function notificationSocketUrl() {
  const base = (import.meta.env.VITE_API_GATEWAY_URL || "").replace(/\/+$/, "");
  return `${base}${NOTIFICATION_NAMESPACE}`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const count = (value) => (Number.isInteger(value) && value >= 0 ? value : null);

/** Normalises a server payload; returns null for anything the contract does not allow. */
export function parseServerEvent(event, payload) {
  if (!payload || typeof payload !== "object") return null;
  if (event === "notification.deleted") {
    const { ids } = payload;
    if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => typeof id === "string" && UUID.test(id))) return null;
    return { ids };
  }
  const unreadCount = count(payload.unreadCount);
  const urgentUnreadCount = count(payload.urgentUnreadCount);
  switch (event) {
    case "notification.read-state": {
      if (unreadCount === null || urgentUnreadCount === null) return null;
      // What changed elsewhere: the ids marked read (PUT /{id}/read) or everything (PUT /read-all).
      if (payload.all === true) return { unreadCount, urgentUnreadCount, all: true };
      const ids = payload.notificationIds;
      if (Array.isArray(ids) && ids.length > 0 && ids.every((id) => typeof id === "string" && UUID.test(id)))
        return { unreadCount, urgentUnreadCount, notificationIds: ids.map((id) => id.toLowerCase()) };
      return { unreadCount, urgentUnreadCount };
    }
    case "notification.created": {
      const notification = payload.notification;
      if (unreadCount === null || urgentUnreadCount === null) return null;
      if (!notification || typeof notification.id !== "string" || typeof notification.message !== "string")
        return null;
      return { notification, unreadCount, urgentUnreadCount };
    }
    case "error":
      return typeof payload.code === "string" ? { code: payload.code } : null;
    default:
      return null;
  }
}

const listeners = new Set();
let socket = null;
let status = "idle";
let refreshing = false;
let lastRefreshAt = 0;
let sessionUpdater = null;

/** SessionContext's updateSession, so a refreshed token reaches the rest of the app. */
export function setNotificationSessionUpdater(update) {
  sessionUpdater = update || null;
}

export function notificationStreamStatus() {
  return status;
}

function notify(kind, payload) {
  for (const listener of [...listeners]) listener[kind]?.(payload);
}

function setStatus(next) {
  if (status === next) return;
  status = next;
  notify("onStatus", next);
}

// Same recovery as chat: refresh once, reconnect with the new token; a fresh
// token that is still refused must not loop refresh → reconnect.
async function recoverSession() {
  const current = socket;
  if (!current || refreshing) return;
  if (Date.now() - lastRefreshAt < REFRESH_COOLDOWN_MS) {
    setStatus("unauthorized");
    return;
  }
  lastRefreshAt = Date.now();
  refreshing = true;
  try {
    const refreshed = await refreshSession();
    if (sessionUpdater) sessionUpdater(refreshed);
    else window.__BADMINTON_SESSION__ = refreshed;
    if (current === socket && !current.connected) current.connect();
  } catch {
    if (current === socket) setStatus("unauthorized");
  } finally {
    refreshing = false;
  }
}

function open() {
  socket = io(notificationSocketUrl(), {
    path: NOTIFICATION_SOCKET_PATH,
    // WebSocket only: browsers omit Origin on same-origin polling GETs, and the
    // server rejects handshakes without an allowed Origin. The WS upgrade always carries it.
    transports: ["websocket"],
    // A function, so every reconnect sends the current (possibly refreshed) token.
    auth: (cb) => cb({ accessToken: window.__BADMINTON_SESSION__?.accessToken || "" }),
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  });
  setStatus("connecting");
  socket.on("connect", () => setStatus("connected"));
  socket.on("disconnect", (reason) => {
    setStatus("disconnected");
    // A server-side disconnect (token expiry) is not retried by Socket.IO itself.
    if (reason === "io server disconnect") void recoverSession();
  });
  socket.on("connect_error", (error) => {
    setStatus("disconnected");
    if (error?.message === "UNAUTHENTICATED") void recoverSession();
  });
  socket.on("notification.created", (payload) => {
    const parsed = parseServerEvent("notification.created", payload);
    if (parsed) notify("onCreated", parsed);
  });
  socket.on("notification.read-state", (payload) => {
    const parsed = parseServerEvent("notification.read-state", payload);
    if (parsed) notify("onReadState", parsed);
  });
  socket.on("notification.deleted", (payload) => {
    const parsed = parseServerEvent("notification.deleted", payload);
    if (parsed) notify("onDeleted", parsed);
  });
  socket.on("error", (payload) => {
    if (parseServerEvent("error", payload)?.code === "TOKEN_EXPIRED") void recoverSession();
  });
}

function close() {
  const current = socket;
  socket = null;
  if (current) {
    current.removeAllListeners();
    current.disconnect();
  }
  status = "idle";
}

/**
 * Subscribes `listener` ({onStatus, onCreated, onReadState, onDeleted}); opens the socket for
 * the first subscriber and closes it after the last one leaves.
 */
export function subscribeNotificationStream(listener) {
  listeners.add(listener);
  if (!socket) open();
  listener.onStatus?.(status);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) close();
  };
}

/** Test helper: forget every socket and cooldown. */
export function resetNotificationStream() {
  listeners.clear();
  close();
  refreshing = false;
  lastRefreshAt = 0;
  sessionUpdater = null;
}
