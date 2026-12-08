import { io } from "socket.io-client";

// Socket.IO namespace /social, path /socket.io (contracts/sockets/social-event.schema.json).
// The token goes in handshake auth only — never in the URL. `auth` is a
// function so every reconnect picks up the current (possibly refreshed) token.
export function socialSocketUrl() {
  const base = (import.meta.env.VITE_API_GATEWAY_URL || "").replace(/\/+$/, "");
  return `${base}/social`;
}

export function connectSocialSocket() {
  return io(socialSocketUrl(), {
    path: "/socket.io",
    // WebSocket only: browsers omit Origin on same-origin polling GETs, and the
    // server rejects handshakes without an allowed Origin. The WS upgrade always carries it.
    transports: ["websocket"],
    auth: (cb) => cb({ accessToken: window.__BADMINTON_SESSION__?.accessToken || "" }),
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
  });
}

export const SOCKET_ERROR_MESSAGES = {
  CONVERSATION_FORBIDDEN: "Bạn không có quyền truy cập cuộc trò chuyện này.",
  CONVERSATION_READ_ONLY: "Cuộc trò chuyện đã khóa, không thể gửi tin mới.",
  FRIENDSHIP_REQUIRED: "Chỉ nhắn tin riêng được với bạn bè.",
  CLIENT_MESSAGE_ID_CONFLICT: "Tin nhắn bị trùng mã gửi, vui lòng gửi lại.",
  MESSAGE_NOT_FOUND: "Tin nhắn không thuộc cuộc trò chuyện này.",
  VALIDATION_FAILED: "Nội dung tin nhắn không hợp lệ.",
  TOKEN_EXPIRED: "Phiên đăng nhập đã hết hạn, đang kết nối lại...",
  UNAUTHENTICATED: "Phiên đăng nhập không hợp lệ, vui lòng đăng nhập lại.",
  INTERNAL_ERROR: "Máy chủ chat gặp lỗi, vui lòng thử lại.",
};

export const newClientMessageId = () =>
  (typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`);
