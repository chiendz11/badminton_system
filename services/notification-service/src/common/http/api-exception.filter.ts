import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from "@nestjs/common";
import type { Response } from "express";
import type { AuthRequest } from "../auth/auth.types";
import type { Telemetry } from "../telemetry";

const CODES: Record<number, string> = {
  400: "VALIDATION_ERROR",
  401: "UNAUTHORIZED",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  413: "PAYLOAD_TOO_LARGE",
  429: "RATE_LIMITED",
  501: "NOT_IMPLEMENTED",
  503: "SERVICE_UNAVAILABLE",
};

/** Status carried by non-Nest errors (body-parser: PayloadTooLargeError 413, malformed JSON 400), kept when 4xx. */
function clientErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
  const value = Number.isInteger(status) ? status : statusCode;
  return typeof value === "number" && Number.isInteger(value) && value >= 400 && value < 500 ? value : undefined;
}

const CLIENT_MESSAGES: Record<number, string> = {
  400: "Dữ liệu gửi lên không hợp lệ",
  413: "Dữ liệu gửi lên quá lớn",
};

/** Renders every error as contracts/shared/error.schema.json: {code, message, requestId, details?}. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  constructor(private readonly telemetry: Telemetry) {}

  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<AuthRequest>();
    const res = http.getResponse<Response>();
    const clientStatus = error instanceof HttpException ? undefined : clientErrorStatus(error);
    const status = error instanceof HttpException ? error.getStatus() : (clientStatus ?? 500);
    const body = error instanceof HttpException ? error.getResponse() : undefined;
    // The raw message of a non-Nest error is never echoed back.
    let message = clientStatus ? (CLIENT_MESSAGES[clientStatus] ?? "Yêu cầu không hợp lệ") : "Lỗi hệ thống, vui lòng thử lại";
    let code = CODES[status] ?? (status >= 500 ? "INTERNAL_ERROR" : "REQUEST_FAILED");
    let details: Record<string, unknown> | undefined;
    if (typeof body === "string") message = body;
    else if (body && typeof body === "object") {
      const b = body as { message?: unknown; code?: unknown };
      if (Array.isArray(b.message)) {
        message = "Dữ liệu không hợp lệ";
        details = { errors: b.message.map(String) };
      } else if (typeof b.message === "string" && b.message) message = b.message;
      if (typeof b.code === "string" && b.code) code = b.code;
    }
    if (status >= 500 && status !== 501 && status !== 503)
      this.telemetry.logger.error({ err: error, requestId: req.requestId }, "request.failed");
    res.status(status).json({
      code,
      message,
      requestId: req.requestId ?? "unknown",
      ...(details ? { details } : {}),
    });
  }
}
