import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { createUserJwtVerifier, type Actor } from "@badminton/auth-contracts";
import type { IdentityConfig } from "./config/environment";
import type { AuthUser } from "./auth";

export const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type EnsureExternalUser = (actor: Actor) => Promise<AuthUser | null>;

export function verifierSource(config: IdentityConfig) {
  return config.jwksUrl
    ? { url: config.jwksUrl }
    : { jwks: config.signing.jwks };
}

export function tokenMatches(
  actual: string | undefined,
  expected: string | undefined,
) {
  if (!expected || !actual) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(actual), digest(expected));
}

export function requireUser(
  config: IdentityConfig,
  byId: (id: string) => Promise<AuthUser | null>,
  adminOnly = false,
  ensureUser?: EnsureExternalUser,
): RequestHandler {
  const verify = createUserJwtVerifier({
    ...verifierSource(config),
    issuer: config.issuer,
    audience: config.audience,
  });
  return async (req, res, next) => {
    let actor: Actor;
    try {
      const header = req.get("authorization");
      if (!header?.startsWith("Bearer ")) throw Error("Missing token");
      actor = await verify(header.slice(7));
      if (!uuidPattern.test(actor.userId)) throw Error("Invalid subject");
    } catch {
      res.status(401).json({ message: "Cần đăng nhập" });
      return;
    }
    let user = await byId(actor.userId);
    if (!user && ensureUser) {
      user = await ensureUser(actor);
    }
    if (
      !user?.isActive ||
      !user.isVerified ||
      user.role !== actor.role ||
      user.authVersion !== actor.authVersion
    ) {
      res.status(401).json({ message: "Cần đăng nhập" });
      return;
    }
    if (adminOnly && user.role !== "super_admin") {
      res.status(403).json({
        message: "Chỉ quản trị viên hệ thống được thực hiện thao tác này",
      });
      return;
    }
    res.locals.actor = user;
    next();
  };
}
