import type { RequestHandler } from "express";
import {
  assertCurrentAccount,
  IdentityLookupError,
  JwksUnavailable,
  type IdentityAccount,
  type VerifyUserJwt,
} from "@badminton/auth-contracts";
import { GatewayError } from "./http-errors";
const PASSWORD_CHANGE_ALLOWED_PATHS = new Set([
  "/api/auth/change-password",
  "/api/auth/logout",
  "/api/auth/refresh",
  "/api/auth/me",
  "/api/identity/me",
]);

export function authenticate(
  verify: VerifyUserJwt,
  lookup: (id: string) => Promise<IdentityAccount>,
): RequestHandler {
  return async (req, res, next) => {
    try {
      if (!req.headers.authorization) return next();
      if (!req.headers.authorization.startsWith("Bearer "))
        throw Error("Invalid bearer");
      const actor = await verify(req.headers.authorization.slice(7));
      const account = await lookup(actor.userId);
      assertCurrentAccount(account, actor.role, actor.authVersion);
      req.actor = {
        ...actor,
        centerId: account.staffCenterId ?? null,
        mustChangePassword: Boolean(account.mustChangePassword),
      };
      if (account.mustChangePassword) {
        const cleanPath = (req.originalUrl || req.path).split("?")[0];
        if (!PASSWORD_CHANGE_ALLOWED_PATHS.has(cleanPath)) {
          res.status(403).json({
            message: "Vui lòng đổi mật khẩu lần đầu trước khi tiếp tục",
            code: "MUST_CHANGE_PASSWORD",
          });
          return;
        }
      }
      next();
    } catch (error) {
      next(
        new GatewayError(
          error instanceof IdentityLookupError ? error.status : error instanceof JwksUnavailable ? 503 : 401,
          error instanceof IdentityLookupError || error instanceof JwksUnavailable
            ? error.message
            : "Danh tính không hợp lệ",
        ),
      );
    }
  };
}
