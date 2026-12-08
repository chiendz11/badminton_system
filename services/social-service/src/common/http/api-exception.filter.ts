import { ArgumentsHost, Catch, ExceptionFilter, HttpException } from "@nestjs/common";
import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import type { Telemetry } from "../observability/telemetry";
import { AppError, DEFAULT_CODES } from "./app-error";

const CLIENT_ERROR_MESSAGES: Record<number, string> = {
  400: "Nội dung yêu cầu không hợp lệ",
  413: "Nội dung yêu cầu quá lớn",
  415: "Kiểu nội dung không được hỗ trợ",
};

/** A 4xx carried by a non-Nest error (http-errors from body-parser sets status/statusCode). */
function clientErrorStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
  const value = typeof status === "number" ? status : statusCode;
  return typeof value === "number" && Number.isInteger(value) && value >= 400 && value < 500 ? value : undefined;
}

/** Renders every failure as contracts/shared/error.schema.json: {code, message, requestId, details?}. */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  constructor(private readonly telemetry: Telemetry) {}

  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    const req = http.getRequest<Request & { requestId?: string }>();
    const res = http.getResponse<Response>();
    const requestId = req.requestId ?? randomUUID();
    const status = error instanceof HttpException ? error.getStatus() : (clientErrorStatus(error) ?? 500);
    let code = DEFAULT_CODES[status] ?? (status >= 500 ? "INTERNAL_ERROR" : "REQUEST_FAILED");
    let message = "Lỗi hệ thống, vui lòng thử lại";
    let details: Record<string, unknown> | undefined;
    if (error instanceof AppError) {
      code = error.code;
      message = error.message;
      details = error.details;
    } else if (error instanceof HttpException && status < 500) {
      const body = error.getResponse();
      const raw =
        typeof body === "string"
          ? body
          : typeof body === "object" && body && "message" in body
            ? (body as { message: unknown }).message
            : error.message;
      message = Array.isArray(raw) ? raw.join("; ") : String(raw || "Yêu cầu không hợp lệ");
    } else if (error instanceof HttpException) {
      message = error.message || message;
    } else if (status < 500) {
      // body-parser & co. (413 too large, 400 malformed JSON, 415 charset): their text is English and
      // may echo internals, so only the status is kept.
      message = CLIENT_ERROR_MESSAGES[status] ?? "Yêu cầu không hợp lệ";
    }
    if (status >= 500)
      this.telemetry.logger.error({ err: error, requestId }, "request.failed");
    res.status(status).json({ code, message, requestId, ...(details ? { details } : {}) });
  }
}
