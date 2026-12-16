import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Router, type CookieOptions, type RequestHandler, type Response } from "express";
import jwt from "jsonwebtoken";
import { compare, hash } from "bcryptjs";
import { rateLimit } from "express-rate-limit";
import type { IdentityConfig } from "./config/environment";
import { requireUser, type EnsureExternalUser } from "./access";
import type { KeycloakAdminClient } from "./keycloak-admin";

export interface AuthUser {
  id: string;
  email: string;
  passwordHash: string | null;
  role: "user" | "staff" | "center_manager" | "super_admin";
  isActive: boolean;
  isVerified: boolean;
  authVersion: number;
  mustChangePassword?: boolean;
  profile: { name: string; avatarFileId?: string | null; avatarUrl?: string | null } | null;
  staffAssignment?: { centerId: string; active: boolean } | null;
}
type SessionUser = Pick<
  AuthUser,
  | "id"
  | "email"
  | "role"
  | "profile"
  | "authVersion"
  | "mustChangePassword"
  | "staffAssignment"
>;

export interface UserStore {
  byEmail(email: string): Promise<AuthUser | null>;
  byId(id: string): Promise<AuthUser | null>;
  createSession(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<SessionUser | void>;
  rotateSession(
    tokenHash: string,
    replacementHash: string,
  ): Promise<{ user: SessionUser; expiresAt: Date } | null>;
  revokeSession(tokenHash: string): Promise<void>;
  changePassword?(
    userId: string,
    passwordHash: string,
  ): Promise<SessionUser | null>;
  createPasswordResetToken?(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ): Promise<void>;
  consumePasswordResetToken?(
    tokenHash: string,
    passwordHash: string,
  ): Promise<{ userId: string } | null>;
}

const refreshLifetimeMs = 7 * 24 * 60 * 60 * 1000;
const publicUser = (user: SessionUser) => ({
  userId: user.id,
  email: user.email,
  role: user.role,
  name: user.profile?.name || user.email,
  avatarFileId: user.profile?.avatarFileId ?? null,
  avatarUrl: user.profile?.avatarUrl ?? null,
  mustChangePassword: Boolean(user.mustChangePassword),
  ...(user.staffAssignment?.active
    ? { staffCenterId: user.staffAssignment.centerId }
    : {}),
});
function hashRefreshToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

const refreshCookieName = "refresh_token";
const expiredSessionMessage = "Phiên đăng nhập không hợp lệ hoặc đã hết hạn";

function readRefreshToken(cookieHeader?: string) {
  const prefix = refreshCookieName + "=";
  const cookies = cookieHeader
    ?.split(";")
    .map((cookie) => cookie.trim())
    .filter((cookie) => cookie.startsWith(prefix));
  if (cookies?.length !== 1) return null;
  const token = cookies[0].slice(prefix.length);
  return token.length === 43 && !/[^A-Za-z0-9_-]/.test(token) ? token : null;
}

function refreshCookieOptions(config: IdentityConfig): CookieOptions {
  return {
    httpOnly: true,
    secure: config.secureRefreshCookie,
    sameSite: "lax",
    path: "/api/auth",
  };
}

function respondWithSession(
  res: Response,
  config: IdentityConfig,
  user: SessionUser,
  refreshToken: string,
  expiresAt: Date,
) {
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresIn = Math.min(
    900,
    Math.floor(expiresAt.getTime() / 1000) - issuedAt,
  );
  if (expiresIn < 1) {
    res.status(401).json({ message: expiredSessionMessage });
    return;
  }
  const profile = publicUser(user);
  const accessToken = jwt.sign(
    {
      token_use: "user",
      role: user.role,
      authVersion: user.authVersion,
      name: profile.name,
      iat: issuedAt,
    },
    config.signing.privateKey,
    {
      algorithm: "RS256",
      keyid: config.signing.kid,
      subject: user.id,
      issuer: config.issuer,
      audience: config.audience,
      expiresIn,
      jwtid: randomUUID(),
    },
  );
  res.cookie(refreshCookieName, refreshToken, {
    ...refreshCookieOptions(config),
    expires: expiresAt,
  });
  res.json({ accessToken, tokenType: "Bearer", expiresIn, profile });
}

export function authRouter(
  store: UserStore,
  config: IdentityConfig,
  onAccountChanged?: (userId: string) => Promise<void>,
  sendPasswordReset?: (email: string, token: string) => Promise<boolean>,
  keycloakAdmin?: KeycloakAdminClient,
  ensureUser?: EnsureExternalUser,
) {
  const router = Router();
  const dummyHash = hash("unused-password-for-timing", 12);
  const rejectLegacyAuth: RequestHandler = (_req, res, next) => {
    if (config.legacyLocalAuthEnabled === false) {
      res.status(410).json({
        message: "Xác thực đã chuyển sang Keycloak OIDC",
      });
      return;
    }
    next();
  };
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.post(
    "/login",
    rejectLegacyAuth,
    rateLimit({
      windowMs: 15 * 60 * 1000,
      limit: 20,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      message: { message: "Quá nhiều lần đăng nhập. Thử lại sau." },
    }),
    async (req, res) => {
      const { email, password, portal } = req.body || {};
      if (
        (portal !== undefined && portal !== "web" && portal !== "admin") ||
        typeof email !== "string" ||
        email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        typeof password !== "string" ||
        !password.length ||
        Buffer.byteLength(password, "utf8") > 72
      ) {
        res.status(400).json({ message: "Email hoặc mật khẩu không hợp lệ" });
        return;
      }
      const user = await store.byEmail(email.trim().toLowerCase());
      const matches = await compare(
        password,
        user?.passwordHash || (await dummyHash),
      );
      if (
        !user ||
        !user.isActive ||
        !user.isVerified ||
        !user.passwordHash ||
        !matches
      ) {
        res.status(401).json({ message: "Email hoặc mật khẩu không đúng" });
        return;
      }
      if (portal === "web" && user.role !== "user") {
        res.status(403).json({
          message:
            "Tài khoản quản trị/nhân viên vui lòng đăng nhập tại cổng Quản trị.",
        });
        return;
      }
      if (portal === "admin" && user.role === "user") {
        res.status(403).json({
          message: "Tài khoản người chơi không có quyền truy cập cổng Quản trị.",
        });
        return;
      }
      const refreshToken = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + refreshLifetimeMs);
      const sessionUser = await store.createSession(
        user.id,
        hashRefreshToken(refreshToken),
        expiresAt,
      );
      respondWithSession(
        res,
        config,
        sessionUser ?? user,
        refreshToken,
        expiresAt,
      );
    },
  );

  router.post(
    "/change-password",
    rejectLegacyAuth,
    requireUser(config, store.byId, false, ensureUser),
    async (req, res) => {
      const actor = res.locals.actor as AuthUser;
      const { currentPassword, newPassword } = req.body || {};
      if (
        typeof currentPassword !== "string" ||
        !currentPassword.length ||
        Buffer.byteLength(currentPassword, "utf8") > 72 ||
        typeof newPassword !== "string" ||
        [...newPassword].length < 8 ||
        Buffer.byteLength(newPassword, "utf8") > 72 ||
        /\s/.test(newPassword) ||
        newPassword === currentPassword
      ) {
        res.status(400).json({
          message:
            "Mật khẩu mới phải từ 8–72 ký tự, không chứa khoảng trắng và khác mật khẩu hiện tại",
        });
        return;
      }
      if (
        !actor.passwordHash ||
        !(await compare(currentPassword, actor.passwordHash))
      ) {
        res.status(401).json({ message: "Mật khẩu hiện tại không đúng" });
        return;
      }
      if (!store.changePassword) {
        res.status(501).json({ message: "Chức năng đổi mật khẩu chưa khả dụng" });
        return;
      }
      const updated = await store.changePassword(
        actor.id,
        await hash(newPassword, 12),
      );
      if (!updated) {
        res.status(401).json({ message: "Tài khoản không khả dụng" });
        return;
      }
      await onAccountChanged?.(actor.id).catch(() => undefined);
      const refreshToken = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Date.now() + refreshLifetimeMs);
      const sessionUser = await store.createSession(
        updated.id,
        hashRefreshToken(refreshToken),
        expiresAt,
      );
      respondWithSession(
        res,
        config,
        sessionUser ?? updated,
        refreshToken,
        expiresAt,
      );
    },
  );

  router.post("/refresh", rejectLegacyAuth, async (req, res) => {
    const token = readRefreshToken(req.get("cookie"));
    if (token) {
      const replacement = randomBytes(32).toString("base64url");
      const rotated = await store.rotateSession(
        hashRefreshToken(token),
        hashRefreshToken(replacement),
      );
      if (rotated) {
        respondWithSession(
          res,
          config,
          rotated.user,
          replacement,
          rotated.expiresAt,
        );
        return;
      }
    }
    res.status(401).json({ message: expiredSessionMessage });
  });

  router.post("/logout", async (req, res) => {
    const token = readRefreshToken(req.get("cookie"));
    if (token) await store.revokeSession(hashRefreshToken(token));

    res.clearCookie(refreshCookieName, refreshCookieOptions(config));
    res.status(204).end();
  });

  router.get("/me", requireUser(config, store.byId, false, ensureUser), (_req, res) => {
    res.json({ profile: publicUser(res.locals.actor) });
  });

  const resetRateLimit = rateLimit({
    windowMs: 60_000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { message: "Quá nhiều yêu cầu đặt lại mật khẩu. Thử lại sau." },
  });

  router.post("/forgot-password", rejectLegacyAuth, resetRateLimit, async (req, res) => {
    const emailRaw = req.body?.email;
    const email =
      typeof emailRaw === "string" ? emailRaw.trim().toLowerCase() : "";
    if (
      !email ||
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      res.status(400).json({ message: "Email không hợp lệ" });
      return;
    }
    const user = await store.byEmail(email);
    if (
      user &&
      user.isActive &&
      user.isVerified &&
      user.passwordHash &&
      store.createPasswordResetToken
    ) {
      const token = randomBytes(32).toString("base64url");
      const tokenHash = hashRefreshToken(token);
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000);
      await store.createPasswordResetToken(user.id, tokenHash, expiresAt);
      await sendPasswordReset?.(user.email, token).catch(() => false);
    }
    res.status(202).json({
      message:
        "Nếu email hợp lệ tồn tại trong hệ thống, hướng dẫn đặt lại mật khẩu đã được gửi.",
    });
  });

  router.post("/reset-password", rejectLegacyAuth, resetRateLimit, async (req, res) => {
    const { token, newPassword } = req.body || {};
    if (
      typeof token !== "string" ||
      !token.trim() ||
      token.length > 256 ||
      typeof newPassword !== "string" ||
      [...newPassword].length < 8 ||
      Buffer.byteLength(newPassword, "utf8") > 72 ||
      /\s/.test(newPassword)
    ) {
      res.status(400).json({
        message:
          "Vui lòng cung cấp token hợp lệ và mật khẩu mới từ 8–72 ký tự không chứa khoảng trắng",
      });
      return;
    }
    if (!store.consumePasswordResetToken) {
      res.status(501).json({ message: "Chức năng đặt lại mật khẩu chưa khả dụng" });
      return;
    }
    const result = await store.consumePasswordResetToken(
      hashRefreshToken(token.trim()),
      await hash(newPassword, 12),
    );
    if (!result) {
      res.status(400).json({
        message: "Liên kết đặt lại mật khẩu không hợp lệ hoặc đã hết hạn",
      });
      return;
    }
    await onAccountChanged?.(result.userId).catch(() => undefined);
    res.json({
      message: "Đặt lại mật khẩu thành công. Vui lòng đăng nhập lại.",
    });
  });

  router.post(
    "/verify-password",
    requireUser(config, store.byId, false, ensureUser),
    async (req, res) => {
      const actor = res.locals.actor as AuthUser;
      const currentPassword = req.body?.currentPassword;
      if (
        typeof currentPassword !== "string" ||
        !currentPassword.length ||
        Buffer.byteLength(currentPassword, "utf8") > 72
      ) {
        res.status(400).json({ message: "Vui lòng nhập mật khẩu hiện tại" });
        return;
      }
      if (keycloakAdmin) {
        try {
          const valid = await keycloakAdmin.verifyUserPassword(
            actor.email,
            currentPassword,
          );
          if (!valid) {
            res.status(401).json({ message: "Mật khẩu xác nhận không đúng" });
            return;
          }
          res.json({ verified: true });
          return;
        } catch {
          res.status(503).json({
            message: "Không thể xác minh mật khẩu với hệ thống xác thực",
          });
          return;
        }
      }
      if (
        !actor.passwordHash ||
        !(await compare(currentPassword, actor.passwordHash))
      ) {
        res.status(401).json({ message: "Mật khẩu xác nhận không đúng" });
        return;
      }
      res.json({ verified: true });
    },
  );
  return router;
}
