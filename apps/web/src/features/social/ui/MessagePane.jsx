import React, { useLayoutEffect, useRef, useState } from "react";
import AppIcon from "../../../shared/ui/AppIcon.tsx";

/** Same rule as Social (REST and socket): 1..4000 Unicode code points, not only whitespace. */
export const MAX_MESSAGE_CODE_POINTS = 4000;
const SHOW_COUNTER_FROM = 3500;
/** Within this many px of the bottom, new messages keep the list pinned to the bottom. */
const STICK_THRESHOLD_PX = 80;

export const codePointLength = (text) => Array.from(text).length;

const timeOf = (iso) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleString("vi-VN", { hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" });
};

export default function MessagePane({
  me,
  label,
  messages,
  loading,
  error,
  hasOlder,
  loadingOlder,
  writeAllowed,
  readOnlyText = "Bài pass đã đóng, cuộc trò chuyện chỉ đọc",
  connection,
  peerReadMessageId,
  onLoadOlder,
  onRetryLoad,
  onSend,
  onResend,
  onBack,
}) {
  const [draft, setDraft] = useState("");
  const listRef = useRef(null);
  // Whether the reader is at (or near) the bottom; updated on every scroll of the list.
  const stickRef = useRef(true);
  const last = messages.length ? messages[messages.length - 1] : null;
  const lastKey = last ? last.clientMessageId || last.id : "";
  const lastIsOwnSend = Boolean(last && last.senderUserId === me && last.status === "sending");

  // Scroll the list element itself: scrollIntoView would also scroll the window and push the
  // header/composer off screen. Follow new messages only when already near the bottom, or when
  // the newest message is the one we just sent.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!lastKey) {
      stickRef.current = true; // empty or switching rooms: start at the bottom again
      return;
    }
    if (!list) return;
    if (stickRef.current || lastIsOwnSend) {
      list.scrollTop = list.scrollHeight;
      stickRef.current = true;
    }
  }, [lastKey, lastIsOwnSend]);

  const onListScroll = () => {
    const list = listRef.current;
    if (!list) return;
    stickRef.current = list.scrollHeight - list.scrollTop - list.clientHeight <= STICK_THRESHOLD_PX;
  };

  const content = draft.trim();
  const length = codePointLength(content);
  const tooLong = length > MAX_MESSAGE_CODE_POINTS;
  const canSend = content.length > 0 && !tooLong;

  const submit = (event) => {
    event.preventDefault();
    if (!canSend || !writeAllowed) return;
    onSend(content);
    setDraft("");
  };

  const lastOwnRead = peerReadMessageId
    ? messages.findIndex((m) => m.id === peerReadMessageId)
    : -1;

  return (
    <section className="flex flex-col h-full min-h-0" aria-label="Khung tin nhắn">
      <div className="shrink-0 flex items-center gap-3 px-4 py-3 border-b border-gray-200 bg-white">
        <button
          type="button"
          onClick={onBack}
          className="md:hidden text-gray-600 p-1"
          aria-label="Quay lại danh sách"
        >
          <AppIcon className="arrow-left" aria-hidden="true" />
        </button>
        <div className="min-w-0">
          <h2 className="font-bold text-gray-800 truncate">{label.title}</h2>
          {label.subtitle && <p className="text-xs text-gray-500 truncate">{label.subtitle}</p>}
        </div>
        <span className="ml-auto text-xs text-gray-500" aria-live="polite">
          {connection === "connected"
            ? ""
            : connection === "unauthorized"
              ? "Mất phiên đăng nhập"
              : "Đang kết nối..."}
        </span>
      </div>

      <div
        ref={listRef}
        onScroll={onListScroll}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3 md:px-4 py-4 space-y-2 bg-gray-50"
        data-testid="message-list"
      >
        {hasOlder && (
          <div className="text-center">
            <button
              type="button"
              disabled={loadingOlder}
              onClick={onLoadOlder}
              className="text-sm text-green-700 font-semibold hover:underline disabled:opacity-60"
            >
              {loadingOlder ? "Đang tải..." : "Tải tin nhắn cũ hơn"}
            </button>
          </div>
        )}
        {loading && <p className="text-center text-gray-500 text-sm">Đang tải tin nhắn...</p>}
        {error && (
          <div role="alert" className="text-center text-sm text-red-600">
            {error}{" "}
            <button type="button" className="underline font-semibold" onClick={onRetryLoad}>
              Thử lại
            </button>
          </div>
        )}
        {!loading && !error && messages.length === 0 && (
          <p className="text-center text-gray-400 text-sm py-8">Chưa có tin nhắn. Hãy gửi lời chào!</p>
        )}
        {messages.map((message, index) => {
          const own = message.senderUserId === me;
          return (
            <div key={message.clientMessageId || message.id} className={`flex ${own ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[80%] md:max-w-[65%] ${own ? "items-end" : "items-start"} flex flex-col`}>
                <div
                  className={`px-3 py-2 rounded-2xl whitespace-pre-wrap break-words text-sm ${
                    own ? "bg-green-600 text-white rounded-br-sm" : "bg-white text-gray-800 border border-gray-200 rounded-bl-sm"
                  } ${message.status === "failed" ? "opacity-70" : ""}`}
                >
                  {message.content}
                </div>
                <div className="text-[11px] text-gray-400 mt-0.5 px-1">
                  {message.status === "sending" && <span>Đang gửi...</span>}
                  {message.status === "failed" && (
                    <span className="text-red-500">
                      Gửi thất bại ·{" "}
                      <button type="button" className="underline" onClick={() => onResend(message)}>
                        Gửi lại
                      </button>
                    </span>
                  )}
                  {(!message.status || message.status === "sent") && <span>{timeOf(message.createdAt)}</span>}
                  {own && index === lastOwnRead && <span> · Đã xem</span>}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {writeAllowed ? (
        <form onSubmit={submit} className="shrink-0 p-3 border-t border-gray-200 bg-white">
          <div className="flex gap-2">
            <label htmlFor="chat-input" className="sr-only">
              Nội dung tin nhắn
            </label>
            <textarea
              id="chat-input"
              rows={1}
              value={draft}
              aria-invalid={tooLong || undefined}
              aria-describedby={length >= SHOW_COUNTER_FROM ? "chat-input-count" : undefined}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                // Enter that confirms an IME composition (Vietnamese Telex/VNI, CJK…) is not a send.
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === "Enter" && !e.shiftKey) submit(e);
              }}
              placeholder="Nhập tin nhắn..."
              className="flex-1 min-w-0 resize-none border border-gray-300 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-green-500"
            />
            <button
              type="submit"
              disabled={!canSend}
              className="shrink-0 bg-green-600 hover:bg-green-700 text-white font-bold px-4 rounded-xl disabled:opacity-50"
            >
              Gửi
            </button>
          </div>
          {length >= SHOW_COUNTER_FROM && (
            <p
              id="chat-input-count"
              aria-live="polite"
              className={`mt-1 mb-0 text-right text-xs ${tooLong ? "text-red-600 font-semibold" : "text-gray-500"}`}
            >
              {tooLong ? "Tin nhắn quá dài: " : ""}
              {length}/{MAX_MESSAGE_CODE_POINTS} ký tự
            </p>
          )}
        </form>
      ) : (
        <div className="shrink-0 p-3 border-t border-gray-200 bg-gray-100">
          <p role="status" className="text-sm text-gray-600 text-center mb-2">
            <AppIcon className="lock mr-1" aria-hidden="true" />
            {readOnlyText}
          </p>
          <textarea
            aria-label="Nội dung tin nhắn"
            disabled
            rows={1}
            placeholder="Không thể gửi tin mới"
            className="w-full resize-none border border-gray-200 rounded-xl px-3 py-2 bg-gray-50"
          />
        </div>
      )}
    </section>
  );
}
