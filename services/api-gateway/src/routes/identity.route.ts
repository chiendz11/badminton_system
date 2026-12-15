import { Router, type Request, type Response } from "express";
import type { GatewayConfig } from "../configs/environment";
import { GatewayError } from "../middleware/http-errors";

const refreshCookiePrefix = "refresh_token=";

function forwardRefreshCookie(res: Response, headers: Headers) {
  const cookie = headers
    .getSetCookie()
    .find((value) => value.startsWith(refreshCookiePrefix));
  if (cookie) res.append("Set-Cookie", cookie);
}

export function identityRoutes(
  config: GatewayConfig,
  transport: typeof fetch = fetch,
) {
  const router = Router();

  async function forward(
    req: Request,
    res: Response,
    path: string,
    timeoutMs = config.timeout,
  ) {
    res.set("Cache-Control", "no-store");

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };

    if (path === "/api/auth/refresh" || path === "/api/auth/logout") {
      // Preserve duplicates so Identity can reject ambiguous refresh cookies.
      const cookie = req
        .get("cookie")
        ?.split(";")
        .map((value) => value.trim())
        .filter((value) => value.startsWith(refreshCookiePrefix))
        .join("; ");
      if (cookie) headers.Cookie = cookie;
    } else {
      const authorization = req.get("authorization");
      if (authorization) headers.Authorization = authorization;
    }

    if (req.requestId) {
      headers["X-Request-Id"] = req.requestId;
    }

    if (req.ip) {
      headers["X-Forwarded-For"] = req.ip;
    }

    try {
      const response = await transport(
        `${config.identityUrl || "http://localhost:8084"}${path}`,
        {
          method: req.method,
          headers,
          body: ["POST", "PATCH", "PUT"].includes(req.method)
            ? JSON.stringify(req.body ?? {})
            : undefined,
          signal: AbortSignal.timeout(timeoutMs),
          redirect: "error",
        },
      );

      if (response.status === 204) {
        if (path === "/api/auth/logout")
          forwardRefreshCookie(res, response.headers);
        res.status(204).end();
        return;
      }

      let data: unknown;

      try {
        data = await response.json();
      } catch (error) {
        if (
          error instanceof Error &&
          ["TimeoutError", "AbortError"].includes(error.name)
        ) {
          throw error;
        }

        throw new GatewayError(502, "Identity trả dữ liệu không hợp lệ");
      }

      const retryAfter = response.headers.get("retry-after");

      if (retryAfter) {
        res.set("Retry-After", retryAfter);
      }

      if (
        response.status === 200 &&
        (path === "/api/auth/login" ||
          path === "/api/auth/refresh" ||
          path === "/api/auth/change-password")
      ) {
        forwardRefreshCookie(res, response.headers);
      }
      res.status(response.status).json(data);
    } catch (error) {
      if (error instanceof GatewayError) {
        throw error;
      }

      const timedOut =
        error instanceof Error &&
        ["TimeoutError", "AbortError"].includes(error.name);

      throw new GatewayError(
        timedOut ? 504 : 502,
        timedOut
          ? "Identity phản hồi quá thời gian cho phép"
          : "Không kết nối được Identity",
      );
    }
  }

  router.post("/login", (req, res) => forward(req, res, "/api/auth/login"));

  router.post("/refresh", (req, res) => forward(req, res, "/api/auth/refresh"));

  router.post("/logout", (req, res) => forward(req, res, "/api/auth/logout"));

  // Identity may wait up to five seconds for email delivery after creating the user.
  router.post("/register", (req, res) =>
    forward(req, res, "/api/auth/register", Math.max(config.timeout, 10_000)),
  );

  router.post("/verify-email", (req, res) =>
    forward(req, res, "/api/auth/verify-email"),
  );

  router.post("/resend-verification", (req, res) =>
    forward(req, res, "/api/auth/resend-verification"),
  );

  router.post("/change-password", (req, res) =>
    forward(req, res, "/api/auth/change-password"),
  );

  router.post("/forgot-password", (req, res) =>
    forward(
      req,
      res,
      "/api/auth/forgot-password",
      Math.max(config.timeout, 10_000),
    ),
  );

  router.post("/reset-password", (req, res) =>
    forward(req, res, "/api/auth/reset-password"),
  );

  router.post("/verify-password", (req, res) =>
    forward(req, res, "/api/auth/verify-password"),
  );

  router.get("/me", (req, res) => forward(req, res, "/api/auth/me"));

  return router;
}

export function identityManagementRoutes(
  config: GatewayConfig,
  transport: typeof fetch = fetch,
) {
  const router = Router();
  const allowed = [
    { method: "GET", pattern: /^\/me$/ },
    { method: "PATCH", pattern: /^\/me$/ },
    { method: "GET", pattern: /^\/centers\/mine$/ },
    { method: "GET", pattern: /^\/staff$/ },
    { method: "POST", pattern: /^\/staff$/ },
    { method: "PATCH", pattern: /^\/staff\/[0-9a-f-]{36}$/i },
    { method: "POST", pattern: /^\/partners\/provision$/ },
    { method: "GET", pattern: /^\/users$/ },
    { method: "PATCH", pattern: /^\/users\/[0-9a-f-]{36}\/status$/i },
    { method: "PUT", pattern: /^\/users\/[0-9a-f-]{36}\/role$/i },
    { method: "PUT", pattern: /^\/center-assignments$/ },
  ];
  router.use(async (req, res, next) => {
    if (
      !allowed.some(
        (route) => route.method === req.method && route.pattern.test(req.path),
      )
    ) {
      next();
      return;
    }
    if (!req.actor) throw new GatewayError(401, "Cần đăng nhập");
    res.set("Cache-Control", "no-store");
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    const authorization = req.get("authorization");
    if (authorization) headers.Authorization = authorization;
    if (req.requestId) headers["X-Request-Id"] = req.requestId;
    try {
      const response = await transport(
        `${config.identityUrl || "http://localhost:8084"}/api/v1${req.url}`,
        {
          method: req.method,
          headers,
          body: ["POST", "PATCH", "PUT"].includes(req.method)
            ? JSON.stringify(req.body ?? {})
            : undefined,
          signal: AbortSignal.timeout(
            req.method === "PUT" && /\/role$/.test(req.path)
              ? Math.max(config.timeout, 10000)
              : config.timeout,
          ),
          redirect: "error",
        },
      );
      if (response.status === 204) {
        res.status(204).end();
        return;
      }
      res.status(response.status).json(await response.json());
    } catch (error) {
      const timeout =
        error instanceof Error &&
        ["TimeoutError", "AbortError"].includes(error.name);
      throw new GatewayError(
        timeout ? 504 : 502,
        "Không thể hoàn thành yêu cầu Identity",
      );
    }
  });
  return router;
}
