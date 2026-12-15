import type { NextFunction, Request, Response } from "express";
import { ZodError, type ZodType } from "zod";
import { Prisma } from "../../generated/client";

export class AppError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = "APP_ERROR",
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const badRequest = (message: string, code = "BAD_REQUEST") =>
  new AppError(400, message, code);
export const unauthorized = (message = "Cần đăng nhập hợp lệ") =>
  new AppError(401, message, "UNAUTHORIZED");
export const forbidden = (message = "Bạn không có quyền thực hiện thao tác này") =>
  new AppError(403, message, "FORBIDDEN");
export const notFound = (message = "Không tìm thấy dữ liệu") =>
  new AppError(404, message, "NOT_FOUND");
export const conflict = (message: string, code = "CONFLICT") =>
  new AppError(409, message, code);

export function parseWithSchema<T>(schema: ZodType<T>, data: unknown): T {
  const parsed = schema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = issue?.path?.length ? `${issue.path.join(".")}: ` : "";
    throw badRequest(`${path}${issue?.message || "Dữ liệu không hợp lệ"}`, "VALIDATION_ERROR");
  }
  return parsed.data;
}

export function formatIsoDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function errorHandler() {
  return (err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      return void res.status(err.status).json({
        message: err.message,
        code: err.code,
        requestId: req.requestId,
      });
    }
    if (err instanceof ZodError) {
      return void res.status(400).json({
        message: err.issues[0]?.message || "Dữ liệu không hợp lệ",
        code: "VALIDATION_ERROR",
        requestId: req.requestId,
      });
    }
    if (err instanceof SyntaxError) {
      return void res.status(400).json({
        message: "Nội dung JSON không hợp lệ",
        code: "INVALID_JSON",
        requestId: req.requestId,
      });
    }
    if (err instanceof Prisma.PrismaClientKnownRequestError) {
      if (err.code === "P2002") {
        return void res.status(409).json({
          message: "Dữ liệu bị trùng lặp hoặc xung đột trạng thái",
          code: "UNIQUE_CONFLICT",
          requestId: req.requestId,
        });
      }
      if (err.code === "P2003" || err.code === "P2025") {
        return void res.status(404).json({
          message: "Không tìm thấy bản ghi liên quan",
          code: "NOT_FOUND",
          requestId: req.requestId,
        });
      }
    }
    console.error("[commerce-service] unhandled error:", err);
    return void res.status(500).json({
      message: "Lỗi máy chủ commerce-service",
      code: "INTERNAL_ERROR",
      requestId: req.requestId,
    });
  };
}
