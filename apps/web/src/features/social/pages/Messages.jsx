import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Header from "../../../shared/ui/Header.jsx";
import LoginRequired from "../../../shared/ui/LoginRequired.jsx";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { refreshSession } from "../../../shared/api/auth.js";
import { apiErrorMessage } from "../../../shared/api/errors.js";
import { getPassPost } from "../../pass/api/passPosts.js";
import {
  acceptFriendship,
  declineFriendship,
  listConversations,
  listFriendships,
  listMessages,
  openPrivateConversation,
  removeFriendship,
} from "../api/social.js";
import {
  connectSocialSocket,
  newClientMessageId,
  SOCKET_ERROR_MESSAGES,
} from "../api/socket.js";
import MessagePane from "../ui/MessagePane.jsx";
import FriendSearch from "../ui/FriendSearch.jsx";
import FriendsPanel from "../ui/FriendsPanel.jsx";
import { conversationLabel, peerOf, relativeTime, userLabel } from "../ui/conversationLabel.js";
import { requestUnreadRefresh } from "../unreadMessages.js";
import AppIcon from "../../../shared/ui/AppIcon.tsx";

export const ACK_TIMEOUT_MS = 20_000;
const REFRESH_COOLDOWN_MS = 30_000;
const SEND_FAILURE_CODES = new Set([
  "CONVERSATION_READ_ONLY",
  "CONVERSATION_FORBIDDEN",
  "FRIENDSHIP_REQUIRED",
  "VALIDATION_FAILED",
  "CLIENT_MESSAGE_ID_CONFLICT",
  "INTERNAL_ERROR",
]);

/** Friendships are read page by page (API max 100); stop here even if the server keeps paging. */
export const FRIENDSHIP_PAGE_SIZE = 100;
export const MAX_FRIENDSHIP_PAGES = 20;

const byNewest = (a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0);
const byCreated = (a, b) =>
  Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Merges a freshly fetched page (oldest first) into the shown messages: one entry per id, stored
 * messages in server order, our unsent/failed messages kept at the end unless the page shows they
 * were stored after all (same clientMessageId from us).
 */
export function mergeMessages(shown, fresh, me) {
  const byId = new Map();
  const pending = [];
  for (const m of shown) {
    if (m.id) byId.set(m.id, m);
    else pending.push(m);
  }
  for (const m of fresh) byId.set(m.id, { ...byId.get(m.id), ...m, status: "sent" });
  const storedOwn = new Set(fresh.filter((m) => m.senderUserId === me).map((m) => m.clientMessageId));
  return [...[...byId.values()].sort(byCreated), ...pending.filter((m) => !storedOwn.has(m.clientMessageId))];
}
const PREVIEW_LENGTH = 120;
const preview = (message) => ({
  id: message.id,
  senderUserId: message.senderUserId,
  body: [...message.content].length > PREVIEW_LENGTH ? [...message.content].slice(0, PREVIEW_LENGTH - 1).join("") + "…" : message.content,
  createdAt: message.createdAt,
});

export default function Messages() {
  const { conversationId: activeId } = useParams();
  const navigate = useNavigate();
  const { user, loading: sessionLoading, updateSession } = useContext(SessionContext) || {};
  const me = user?.userId;

  const [conversations, setConversations] = useState([]);
  const [convCursor, setConvCursor] = useState(null);
  const [convLoading, setConvLoading] = useState(true);
  const [convError, setConvError] = useState("");
  const [passPosts, setPassPosts] = useState({});

  const [messages, setMessages] = useState([]);
  const [msgCursor, setMsgCursor] = useState(null);
  const [msgLoading, setMsgLoading] = useState(false);
  const [msgError, setMsgError] = useState("");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [readReceipts, setReadReceipts] = useState({});

  const [connection, setConnection] = useState("connecting");
  const [banner, setBanner] = useState("");

  const [friendships, setFriendships] = useState([]);
  const [friendsError, setFriendsError] = useState("");
  const friendsLoadSeq = useRef(0);
  // userId → displayName learned from "Tìm bạn bè" results; Social also returns
  // names on friendships and conversation members (see knownNames).
  const [names, setNames] = useState({});
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;

  const socketRef = useRef(null);
  const activeRef = useRef(activeId);
  const joinedRef = useRef(null);
  const ackTimers = useRef(new Map());
  const refreshing = useRef(false);
  const lastRefreshAt = useRef(0);
  const meRef = useRef(me);
  meRef.current = me;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  // ---------- conversations ----------
  const loadConversations = useCallback(async (cursor) => {
    if (!cursor) {
      setConvLoading(true);
      setConvError("");
    }
    try {
      const page = await listConversations({ cursor });
      setConversations((prev) => {
        const merged = cursor ? [...prev, ...page.items] : page.items;
        const seen = new Set();
        return merged.filter((c) => (seen.has(c.id) ? false : seen.add(c.id)));
      });
      setConvCursor(page.nextCursor);
    } catch (error) {
      setConvError(apiErrorMessage(error, "Không tải được danh sách cuộc trò chuyện."));
    } finally {
      setConvLoading(false);
    }
  }, []);

  // Every page (the panel splits them into incoming / sent / friends), newest load wins.
  const loadFriendships = useCallback(async () => {
    const seq = ++friendsLoadSeq.current;
    setFriendsError("");
    try {
      const all = [];
      const seen = new Set();
      let cursor;
      for (let page = 0; page < MAX_FRIENDSHIP_PAGES; page += 1) {
        const result = await listFriendships({ cursor, limit: FRIENDSHIP_PAGE_SIZE });
        for (const f of result.items) {
          if (seen.has(f.id)) continue;
          seen.add(f.id);
          all.push(f);
        }
        cursor = result.nextCursor;
        if (!cursor) break;
      }
      if (seq === friendsLoadSeq.current) setFriendships(all);
    } catch {
      if (seq === friendsLoadSeq.current) setFriendsError("Không tải được danh sách bạn bè.");
    }
  }, []);

  useEffect(() => {
    if (sessionLoading || !me) return;
    void loadConversations();
    void loadFriendships();
  }, [sessionLoading, me, loadConversations, loadFriendships]);

  // Pass post context gives seller/buyer role and court info for the label.
  useEffect(() => {
    const missing = conversations
      .filter((c) => c.type === "PASS_BOOKING" && c.contextId && !(c.contextId in passPosts))
      .map((c) => c.contextId);
    if (missing.length === 0) return;
    setPassPosts((prev) => Object.fromEntries([...Object.entries(prev), ...missing.map((id) => [id, null])]));
    for (const postId of new Set(missing)) {
      getPassPost(postId)
        .then((post) => setPassPosts((prev) => ({ ...prev, [postId]: post })))
        .catch(() => {});
    }
  }, [conversations, passPosts]);

  const patchConversation = useCallback((conversationId, patch) => {
    setConversations((prev) =>
      prev.map((c) => (c.id === conversationId ? { ...c, ...patch } : c)).sort(byNewest),
    );
  }, []);

  // ---------- socket ----------
  /**
   * After a reconnect: whatever was sent while we were offline never reached this socket. Reload
   * the conversation list, friendships and the newest page of the open room, merge it by id, then
   * mark the newest peer message read.
   */
  const resyncAfterReconnect = useCallback(async () => {
    void loadConversations();
    void loadFriendships();
    const conversationId = activeRef.current;
    if (!conversationId) return;
    let page;
    try {
      page = await listMessages(conversationId);
    } catch {
      return; // still offline-ish: the next reconnect tries again
    }
    if (activeRef.current !== conversationId) return;
    const fresh = [...page.items].reverse().map((m) => ({ ...m, status: "sent" }));
    const shownIds = new Set(messagesRef.current.filter((m) => m.id).map((m) => m.id));
    // More than a page arrived while offline: the loaded history no longer joins up, start over
    // from the fresh page (older ones via "Tải tin nhắn cũ hơn").
    const gap = page.nextCursor && shownIds.size > 0 && !fresh.some((m) => shownIds.has(m.id));
    if (gap || shownIds.size === 0) setMsgCursor(page.nextCursor);
    for (const m of fresh)
      if (m.senderUserId === meRef.current && ackTimers.current.has(m.clientMessageId)) {
        clearTimeout(ackTimers.current.get(m.clientMessageId));
        ackTimers.current.delete(m.clientMessageId);
      }
    setMessages((prev) =>
      gap ? mergeMessages(prev.filter((m) => !m.id), fresh, meRef.current) : mergeMessages(prev, fresh, meRef.current),
    );
    setMsgError("");
    const lastFromPeer = [...fresh].reverse().find((m) => m.senderUserId !== meRef.current);
    if (lastFromPeer) socketRef.current?.emit("markRead", { conversationId, messageId: lastFromPeer.id });
  }, [loadConversations, loadFriendships]);

  const markFailed = useCallback((predicate) => {
    setMessages((prev) =>
      prev.map((m) => (m.status === "sending" && predicate(m) ? { ...m, status: "failed" } : m)),
    );
  }, []);

  const recoverSession = useCallback(async () => {
    const socket = socketRef.current;
    if (!socket || refreshing.current) return;
    // A fresh token that is still rejected must not loop refresh → reconnect.
    if (Date.now() - lastRefreshAt.current < REFRESH_COOLDOWN_MS) {
      setConnection("unauthorized");
      setBanner(SOCKET_ERROR_MESSAGES.UNAUTHENTICATED);
      return;
    }
    lastRefreshAt.current = Date.now();
    refreshing.current = true;
    try {
      const refreshed = await refreshSession();
      updateSession?.(refreshed);
      if (!socket.connected) socket.connect();
    } catch {
      setConnection("unauthorized");
      setBanner(SOCKET_ERROR_MESSAGES.UNAUTHENTICATED);
    } finally {
      refreshing.current = false;
    }
  }, [updateSession]);

  useEffect(() => {
    if (sessionLoading || !me) return undefined;
    const socket = connectSocialSocket();
    socketRef.current = socket;
    const timers = ackTimers.current;
    let connectedBefore = false;
    setConnection("connecting");

    socket.on("connect", () => {
      setConnection("connected");
      setBanner("");
      joinedRef.current = null;
      if (activeRef.current) {
        socket.emit("joinConversation", { conversationId: activeRef.current });
        joinedRef.current = activeRef.current;
      }
      if (connectedBefore) void resyncAfterReconnect();
      connectedBefore = true;
    });
    socket.on("disconnect", (reason) => {
      setConnection("connecting");
      joinedRef.current = null;
      // A server-side disconnect is not retried by Socket.IO automatically.
      if (reason === "io server disconnect") void recoverSession();
    });
    socket.on("connect_error", (error) => {
      if (error?.message === "UNAUTHENTICATED") void recoverSession();
      else setConnection("connecting");
    });
    socket.on("messageAck", ({ messageId, clientMessageId, conversationId }) => {
      clearTimeout(timers.get(clientMessageId));
      timers.delete(clientMessageId);
      if (conversationId !== activeRef.current) return;
      setMessages((prev) =>
        prev.map((m) =>
          m.clientMessageId === clientMessageId ? { ...m, id: messageId, status: "sent" } : m,
        ),
      );
    });
    socket.on("newMessage", (message) => {
      const fromPeer = message.senderUserId !== meRef.current;
      const isOpen = message.conversationId === activeRef.current;
      const known = conversationsRef.current.find((c) => c.id === message.conversationId);
      // A room we have not listed yet (e.g. a new pass buyer): reload the first page.
      if (!known) void loadConversations();
      setConversations((prev) =>
        prev
          .map((c) =>
            c.id === message.conversationId
              ? {
                  ...c,
                  updatedAt: message.createdAt,
                  lastMessage: preview(message),
                  unreadCount: fromPeer && !isOpen ? (c.unreadCount || 0) + 1 : c.unreadCount,
                }
              : c,
          )
          .sort(byNewest),
      );
      if (fromPeer) requestUnreadRefresh();
      if (!isOpen) return;
      setMessages((prev) => {
        const index = prev.findIndex(
          (m) => m.id === message.id || m.clientMessageId === message.clientMessageId,
        );
        if (index === -1) return [...prev, { ...message, status: "sent" }];
        const next = [...prev];
        next[index] = { ...message, status: "sent" };
        return next;
      });
      if (message.senderUserId !== meRef.current)
        socket.emit("markRead", { conversationId: message.conversationId, messageId: message.id });
    });
    socket.on("readReceipt", ({ conversationId, userId, messageId }) => {
      if (userId === meRef.current) {
        // Read here or in another tab: this room has nothing unread for us any more.
        patchConversation(conversationId, { unreadCount: 0 });
        requestUnreadRefresh();
        return;
      }
      setReadReceipts((prev) => ({ ...prev, [conversationId]: messageId }));
    });
    socket.on("conversationUpdated", ({ conversationId, writeAllowed }) => {
      patchConversation(conversationId, { writeAllowed });
      // Sent when a friendship is accepted or ended: the friends panel is stale too.
      void loadFriendships();
    });
    socket.on("error", (payload) => {
      const code = payload?.code;
      if (code === "TOKEN_EXPIRED" || code === "UNAUTHENTICATED") {
        setBanner(SOCKET_ERROR_MESSAGES.TOKEN_EXPIRED);
        void recoverSession();
        return;
      }
      setBanner(SOCKET_ERROR_MESSAGES[code] || "Có lỗi xảy ra với kết nối chat.");
      if (code === "CONVERSATION_READ_ONLY" && activeRef.current)
        patchConversation(activeRef.current, { writeAllowed: false });
      // Errors carry no clientMessageId, so pending sends in the open room fail together.
      if (SEND_FAILURE_CODES.has(code)) markFailed(() => true);
    });

    return () => {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      joinedRef.current = null;
    };
  }, [sessionLoading, me, recoverSession, patchConversation, markFailed, loadConversations, loadFriendships, resyncAfterReconnect]);

  // ---------- active conversation ----------
  const loadMessages = useCallback(async (conversationId) => {
    setMsgLoading(true);
    setMsgError("");
    setMessages([]);
    setMsgCursor(null);
    try {
      const page = await listMessages(conversationId);
      if (activeRef.current !== conversationId) return;
      const ordered = [...page.items].reverse().map((m) => ({ ...m, status: "sent" }));
      setMessages(ordered);
      setMsgCursor(page.nextCursor);
      // Mark the newest message from the other side read, even if we replied after it.
      const lastFromPeer = [...ordered].reverse().find((m) => m.senderUserId !== meRef.current);
      if (lastFromPeer)
        socketRef.current?.emit("markRead", { conversationId, messageId: lastFromPeer.id });
    } catch (error) {
      if (activeRef.current === conversationId)
        setMsgError(apiErrorMessage(error, "Không tải được tin nhắn."));
    } finally {
      if (activeRef.current === conversationId) setMsgLoading(false);
    }
  }, []);

  useEffect(() => {
    activeRef.current = activeId;
    const socket = socketRef.current;
    if (socket?.connected) {
      if (joinedRef.current && joinedRef.current !== activeId)
        socket.emit("leaveConversation", { conversationId: joinedRef.current });
      if (activeId && joinedRef.current !== activeId)
        socket.emit("joinConversation", { conversationId: activeId });
      joinedRef.current = activeId || null;
    }
    setBanner("");
    if (activeId) patchConversation(activeId, { unreadCount: 0 });
    if (activeId && me && !sessionLoading) void loadMessages(activeId);
    else setMessages([]);
  }, [activeId, me, sessionLoading, loadMessages, patchConversation]);

  const loadOlder = async () => {
    if (!activeId || !msgCursor) return;
    setLoadingOlder(true);
    try {
      const page = await listMessages(activeId, { cursor: msgCursor });
      const older = [...page.items].reverse().map((m) => ({ ...m, status: "sent" }));
      setMessages((prev) => [...older, ...prev]);
      setMsgCursor(page.nextCursor);
    } catch (error) {
      setBanner(apiErrorMessage(error, "Không tải được tin nhắn cũ."));
    } finally {
      setLoadingOlder(false);
    }
  };

  const emitSend = (conversationId, clientMessageId, content) => {
    const socket = socketRef.current;
    socket?.emit("sendMessage", { conversationId, clientMessageId, content });
    clearTimeout(ackTimers.current.get(clientMessageId));
    ackTimers.current.set(
      clientMessageId,
      setTimeout(() => {
        ackTimers.current.delete(clientMessageId);
        markFailed((m) => m.clientMessageId === clientMessageId);
      }, ACK_TIMEOUT_MS),
    );
  };

  const handleSend = (content) => {
    if (!activeId) return;
    const clientMessageId = newClientMessageId();
    setMessages((prev) => [
      ...prev,
      {
        id: null,
        clientMessageId,
        conversationId: activeId,
        senderUserId: me,
        content,
        createdAt: new Date().toISOString(),
        status: "sending",
      },
    ]);
    emitSend(activeId, clientMessageId, content);
  };

  // Resend keeps the same clientMessageId, so the server dedupes it.
  const handleResend = (message) => {
    setMessages((prev) =>
      prev.map((m) => (m.clientMessageId === message.clientMessageId ? { ...m, status: "sending" } : m)),
    );
    emitSend(message.conversationId, message.clientMessageId, message.content);
  };

  // ---------- friendships ----------
  const replaceFriendship = useCallback((friendship) => {
    setFriendships((prev) =>
      prev.some((f) => f.id === friendship.id)
        ? prev.map((f) => (f.id === friendship.id ? friendship : f))
        : [friendship, ...prev],
    );
  }, []);
  const dropFriendship = useCallback((friendshipId) => {
    setFriendships((prev) => prev.filter((f) => f.id !== friendshipId));
  }, []);

  // Names Social sent with friendships and conversations, then search results.
  const knownNames = useMemo(() => {
    const result = { ...names };
    for (const f of friendships) {
      if (f.requesterDisplayName) result[f.requesterUserId] = f.requesterDisplayName;
      if (f.targetDisplayName) result[f.targetUserId] = f.targetDisplayName;
    }
    for (const c of conversations)
      for (const m of c.members || []) if (m.displayName) result[m.userId] = m.displayName;
    return result;
  }, [names, friendships, conversations]);

  const handleAccept = async (friendship) => {
    replaceFriendship(await acceptFriendship(friendship.id));
  };
  const handleDecline = async (friendship) => {
    await declineFriendship(friendship.id);
    dropFriendship(friendship.id);
  };
  const handleCancel = async (friendship) => {
    await removeFriendship(friendship.id);
    dropFriendship(friendship.id);
  };
  const handleUnfriend = async (friendship) => {
    await removeFriendship(friendship.id);
    dropFriendship(friendship.id);
    const peer = friendship.requesterUserId === me ? friendship.targetUserId : friendship.requesterUserId;
    // The server also sends conversationUpdated; lock right away so the input closes now.
    setConversations((prev) =>
      prev.map((c) => (c.type === "PRIVATE" && peerOf(c, me) === peer ? { ...c, writeAllowed: false } : c)),
    );
  };

  const openPrivateWith = async (peer) => {
    const conversation = await openPrivateConversation(peer);
    setConversations((prev) =>
      prev.some((c) => c.id === conversation.id) ? prev : [conversation, ...prev],
    );
    navigate(`/messages/${conversation.id}`);
  };

  const handleOpenPrivate = (friendship) =>
    openPrivateWith(friendship.requesterUserId === me ? friendship.targetUserId : friendship.requesterUserId);

  const rememberNames = useCallback((items) => {
    if (items.length === 0) return;
    setNames((prev) => {
      const next = { ...prev };
      for (const item of items) next[item.userId] = item.displayName;
      return next;
    });
  }, []);


  // ---------- render ----------
  if (!sessionLoading && !me) {
    return (
      <>
        <Header />
        <main className="container mx-auto px-4 pt-28 pb-10">
          <LoginRequired message="Đăng nhập để xem tin nhắn của bạn." />
        </main>
      </>
    );
  }

  const active = conversations.find((c) => c.id === activeId);
  const activeLabel = active
    ? conversationLabel(active, me, passPosts[active.contextId], knownNames)
    : { title: "Cuộc trò chuyện", subtitle: "" };
  const writeAllowed = active ? active.writeAllowed !== false : true;

  return (
    // Fixed viewport height (dvh follows the mobile browser bars): the page never grows with the
    // number of messages; the message list scrolls inside and the composer stays on screen.
    <div data-testid="messages-page" className="h-[100dvh] bg-gray-100 flex flex-col overflow-hidden">
      <Header />
      <main className="container mx-auto px-0 md:px-4 pt-24 pb-0 md:pb-4 flex-1 min-h-0 flex flex-col">
        {banner && (
          <div role="alert" className="shrink-0 mx-3 md:mx-0 mb-3 rounded-lg bg-yellow-50 border border-yellow-200 text-yellow-800 text-sm p-3 flex justify-between gap-2">
            <span>{banner}</span>
            <button type="button" aria-label="Đóng thông báo" onClick={() => setBanner("")}>
              <AppIcon className="times" aria-hidden="true" />
            </button>
          </div>
        )}
        <div className="flex-1 min-h-0 bg-white md:rounded-xl shadow overflow-hidden flex">
          <aside
            className={`${activeId ? "hidden md:flex" : "flex"} w-full md:w-80 flex-col border-r border-gray-200 min-h-0`}
            aria-label="Danh sách cuộc trò chuyện"
          >
            <h1 className="px-4 py-3 text-lg font-bold text-gray-800 border-b border-gray-200">Tin nhắn</h1>
            <div className="flex-1 overflow-y-auto">
              <FriendSearch
                onResults={rememberNames}
                onRequested={replaceFriendship}
                onAccepted={replaceFriendship}
                onRemoved={dropFriendship}
                onMessage={openPrivateWith}
              />
              {convLoading && <p className="p-4 text-sm text-gray-500">Đang tải...</p>}
              {convError && (
                <div role="alert" className="p-4 text-sm text-red-600">
                  {convError}{" "}
                  <button type="button" className="underline font-semibold" onClick={() => loadConversations()}>
                    Thử lại
                  </button>
                </div>
              )}
              {!convLoading && !convError && conversations.length === 0 && (
                <p className="p-4 text-sm text-gray-500">
                  Chưa có cuộc trò chuyện nào. Tìm bạn bè ở ô phía trên, hoặc bấm “Nhắn tin” trên một tin ở Chợ Pass.
                </p>
              )}
              <ul className="list-none pl-0 mb-0">
                {conversations.map((conversation) => {
                  const label = conversationLabel(conversation, me, passPosts[conversation.contextId], knownNames);
                  const last = conversation.lastMessage;
                  const unread = conversation.id === activeId ? 0 : conversation.unreadCount || 0;
                  const lastLine = last
                    ? `${last.senderUserId === me ? "Bạn: " : ""}${last.body}`
                    : label.subtitle;
                  return (
                    <li key={conversation.id}>
                      <button
                        type="button"
                        onClick={() => navigate(`/messages/${conversation.id}`)}
                        aria-current={conversation.id === activeId ? "true" : undefined}
                        className={`w-full text-left px-4 py-3 border-b border-gray-100 hover:bg-gray-50 ${
                          conversation.id === activeId ? "bg-green-50" : ""
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span className={`truncate ${unread > 0 ? "font-bold text-gray-900" : "font-semibold text-gray-800"}`}>
                            {label.title}
                          </span>
                          {conversation.writeAllowed === false && (
                            <AppIcon className="lock text-gray-400 text-xs" title="Chỉ đọc" aria-label="Chỉ đọc" />
                          )}
                          {last && (
                            <time
                              dateTime={last.createdAt}
                              className="ml-auto shrink-0 text-[11px] text-gray-500"
                            >
                              {relativeTime(last.createdAt)}
                            </time>
                          )}
                        </span>
                        <span className="flex items-center gap-2">
                          <span className={`flex-1 min-w-0 text-xs truncate ${unread > 0 ? "text-gray-900 font-semibold" : "text-gray-500"}`}>
                            {lastLine}
                          </span>
                          {unread > 0 && (
                            <span
                              className="shrink-0 min-w-[1.25rem] h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-bold leading-5 text-center"
                              aria-label={`${unread} tin chưa đọc`}
                            >
                              {unread > 99 ? "99+" : unread}
                            </span>
                          )}
                        </span>
                        {last && <span className="block text-[11px] text-gray-400 truncate">{label.subtitle}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              {convCursor && (
                <button
                  type="button"
                  onClick={() => loadConversations(convCursor)}
                  className="w-full py-2 text-sm font-semibold text-green-700 hover:underline"
                >
                  Xem thêm
                </button>
              )}

              <FriendsPanel
                me={me}
                friendships={friendships}
                loadError={friendsError}
                onReload={loadFriendships}
                nameOf={(userId) => userLabel(userId, knownNames)}
                onAccept={handleAccept}
                onDecline={handleDecline}
                onCancel={handleCancel}
                onUnfriend={handleUnfriend}
                onMessage={handleOpenPrivate}
              />
            </div>
          </aside>

          <div className={`${activeId ? "flex" : "hidden md:flex"} flex-1 flex-col min-w-0 min-h-0`}>
            {activeId ? (
              <MessagePane
                me={me}
                label={activeLabel}
                messages={messages}
                loading={msgLoading}
                error={msgError}
                hasOlder={Boolean(msgCursor)}
                loadingOlder={loadingOlder}
                writeAllowed={writeAllowed}
                readOnlyText={
                  active?.type === "PRIVATE"
                    ? "Cuộc trò chuyện chỉ đọc"
                    : "Bài pass đã đóng, cuộc trò chuyện chỉ đọc"
                }
                connection={connection}
                peerReadMessageId={readReceipts[activeId]}
                onLoadOlder={loadOlder}
                onRetryLoad={() => loadMessages(activeId)}
                onSend={handleSend}
                onResend={handleResend}
                onBack={() => navigate("/messages")}
              />
            ) : (
              <div className="flex-1 flex items-center justify-center text-gray-400 p-6 text-center">
                <div>
                  <AppIcon className="comments text-5xl mb-3" aria-hidden="true" />
                  <p>Chọn một cuộc trò chuyện để bắt đầu.</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
