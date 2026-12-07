import { Router } from "express";
import type { GatewayConfig } from "../configs/environment";

const COMMERCE_PATH_PATTERN =
  /^\/v1\/(products|inventory|stock-receipts|sales(\/[0-9a-fA-F-]{36})?|invoices\/[0-9a-fA-F-]{36}|reports\/sales|partner-contracts(\/[0-9a-fA-F-]{36}(\/status)?)?)\/?$/;

const ALLOWED_METHODS = ["GET", "POST", "PATCH"];

export function commerceRoutes(
  config: GatewayConfig,
  transport: typeof fetch = fetch,
) {
  const router = Router();

  router.use(async (req, res, next) => {
    if (
      !COMMERCE_PATH_PATTERN.test(req.path) ||
      !ALLOWED_METHODS.includes(req.method)
    ) {
      return next();
    }

    const baseUrl = config.commerceUrl || "http://localhost:3003";
    // Router gắn dưới /api nên req.url có dạng /v1/products?... -> nối thành /api/v1/products?...
    const target = new URL("/api" + req.url, baseUrl);

    const headers: Record<string, string> = {
      Accept: "application/json",
    };

    const authorization = req.get("authorization");
    if (authorization) {
      headers.Authorization = authorization;
    }

    const requestId = req.requestId || req.get("x-request-id");
    if (requestId) {
      headers["X-Request-Id"] = requestId;
    }

    const idempotencyKey = req.get("idempotency-key");
    if (idempotencyKey) {
      headers["Idempotency-Key"] = idempotencyKey;
    }

    const hasBody = ["POST", "PATCH"].includes(req.method);
    if (hasBody) {
      headers["Content-Type"] = "application/json";
    }

    try {
      const upstream = await transport(target, {
        method: req.method,
        headers,
        body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
        signal: AbortSignal.timeout(config.commerceTimeout || 5000),
        redirect: "manual",
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        return res.status(502).json({
          message: "Commerce Service trả về redirect",
        });
      }

      const upstreamRequestId = upstream.headers.get("x-request-id");
      if (upstreamRequestId) {
        res.setHeader("X-Request-Id", upstreamRequestId);
      }

      if (upstream.status === 204) {
        return res.status(204).end();
      }

      const responseBody = await upstream.text();
      const contentType =
        upstream.headers.get("content-type") || "application/json";

      return res
        .status(upstream.status)
        .type(contentType)
        .send(responseBody);
    } catch (error) {
      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");

      return res.status(isTimeout ? 504 : 502).json({
        message: isTimeout
          ? "Commerce Service phản hồi quá thời gian"
          : "Commerce Service không sẵn sàng",
      });
    }
  });

  return router;
}