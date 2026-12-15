import { HttpException } from "@nestjs/common";

/** HTTP error that carries the stable machine code of contracts/shared/error.schema.json. */
export class AppError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super({ code, message, details }, status);
  }
}

export const Errors = {
  conversationForbidden: () =>
    new AppError(403, "CONVERSATION_FORBIDDEN", "Bạn không có quyền truy cập cuộc trò chuyện này"),
  readOnly: () =>
    new AppError(403, "CONVERSATION_READ_ONLY", "Cuộc trò chuyện đã khóa, không thể gửi tin mới"),
  notFriends: () =>
    new AppError(403, "FRIENDSHIP_REQUIRED", "Chỉ nhắn tin riêng được với bạn bè"),
  messageConflict: () =>
    new AppError(409, "CLIENT_MESSAGE_ID_CONFLICT", "clientMessageId đã được dùng cho nội dung khác"),
  messageNotFound: () =>
    new AppError(404, "MESSAGE_NOT_FOUND", "Tin nhắn không thuộc cuộc trò chuyện này"),
  coreUnavailable: () =>
    new AppError(503, "BOOKING_CORE_UNAVAILABLE", "Không xác minh được bài pass, vui lòng thử lại"),
  passPostNotFound: () => new AppError(404, "PASS_POST_NOT_FOUND", "Không tìm thấy bài pass"),
  passPostNotActive: () =>
    new AppError(409, "PASS_POST_NOT_ACTIVE", "Bài pass không còn mở để trao đổi"),
  socialSessionNotFound: () =>
    new AppError(404, "SOCIAL_SESSION_NOT_FOUND", "Không tìm thấy kèo giao lưu"),
  selfConversation: () =>
    new AppError(400, "SELF_CONVERSATION", "Không thể tự nhắn tin với chính mình"),
  invalidCursor: () => new AppError(400, "INVALID_CURSOR", "cursor không hợp lệ"),
};

export const DEFAULT_CODES: Record<number, string> = {
  400: "VALIDATION_FAILED",
  401: "UNAUTHENTICATED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  415: "UNSUPPORTED_MEDIA_TYPE",
  429: "RATE_LIMITED",
  503: "SERVICE_UNAVAILABLE",
};
