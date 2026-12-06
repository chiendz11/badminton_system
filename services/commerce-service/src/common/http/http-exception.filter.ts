import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import type { Response } from "express";
import type { RequestWithContext } from "./request-context";

function defaultCodeForStatus(status: number): string {
  switch (status) {
    case HttpStatus.BAD_REQUEST:
      return "VALIDATION_ERROR";
    case HttpStatus.UNAUTHORIZED:
      return "UNAUTHENTICATED";
    case HttpStatus.FORBIDDEN:
      return "FORBIDDEN";
    case HttpStatus.NOT_FOUND:
      return "NOT_FOUND";
    case HttpStatus.CONFLICT:
      return "CONFLICT";
    case HttpStatus.TOO_MANY_REQUESTS:
      return "RATE_LIMITED";
    case HttpStatus.SERVICE_UNAVAILABLE:
      return "DEPENDENCY_UNAVAILABLE";
    default:
      return "INTERNAL_ERROR";
  }
}

@Catch()
export class CommerceExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<RequestWithContext>();
    const requestId = req.requestId || "unknown";

    res.setHeader("X-Request-Id", requestId);

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();
      let code = defaultCodeForStatus(status);
      let message = exception.message;
      let details: Record<string, unknown> | undefined;

      if (typeof rawResponse === "object" && rawResponse !== null) {
        const body = rawResponse as Record<string, unknown>;
        if (typeof body.code === "string") code = body.code;
        if (Array.isArray(body.message)) {
          message = body.message.join("; ");
          details = { fields: body.message };
        } else if (typeof body.message === "string") {
          message = body.message;
        }
        if (typeof body.details === "object" && body.details !== null) {
          details = body.details as Record<string, unknown>;
        }
      }

      res.status(status).json({
        code,
        message,
        requestId,
        ...(details ? { details } : {}),
      });
      return;
    }

    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      code: "INTERNAL_ERROR",
      message: "Lỗi hệ thống nội bộ",
      requestId,
    });
  }
}