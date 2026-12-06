import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

export interface RequestWithContext extends Request {
  requestId?: string;
}

export function resolveRequestId(rawHeader: unknown): string {
  if (typeof rawHeader === "string" && REQUEST_ID_PATTERN.test(rawHeader.trim())) {
    return rawHeader.trim();
  }
  return randomUUID();
}

export function requestContextMiddleware(
  req: RequestWithContext,
  res: Response,
  next: NextFunction,
): void {
  const requestId = resolveRequestId(req.headers["x-request-id"]);
  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);
  next();
}