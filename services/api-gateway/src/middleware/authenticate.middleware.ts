import type { RequestHandler } from "express";
import {
  assertCurrentAccount,
  IdentityLookupError,
  JwksUnavailable,
  type IdentityAccount,
  type VerifyUserJwt,
} from "@badminton/auth-contracts";
import { GatewayError } from "./http-errors";
export function authenticate(
  verify: VerifyUserJwt,
  lookup: (id: string) => Promise<IdentityAccount>,
): RequestHandler {
  return async (req, _res, next) => {
    try {
      if (!req.headers.authorization) return next();
      if (!req.headers.authorization.startsWith("Bearer "))
        throw Error("Invalid bearer");
      const actor = await verify(req.headers.authorization.slice(7));
      assertCurrentAccount(await lookup(actor.userId), actor.role, actor.authVersion);
      req.actor = actor;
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
