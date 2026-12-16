import { randomBytes } from "node:crypto";
import { createM2mJwtVerifier, M2mAuthorizationError, M2M_AUDIENCES, M2M_SCOPES, requireM2m } from "@badminton/auth-contracts";
import { hash } from "bcryptjs";
import { Router, type RequestHandler } from "express";
import type { IdentityConfig } from "./config/environment";
import { requireUser, uuidPattern, verifierSource, type EnsureExternalUser } from "./access";
import type { AuthUser } from "./auth";
import { normalizeEmailAddress } from "./email-verification";
import type { KeycloakAdminClient } from "./keycloak-admin";

export type UserRole = AuthUser["role"];
export interface DirectoryUser {
  userId: string;
  email: string;
  name: string;
  phone: string | null;
  avatarFileId?: string | null;
  avatarUrl?: string | null;
  role: UserRole;
  isActive: boolean;
  isVerified: boolean;
  version: number;
  authVersion: number;
  mustChangePassword?: boolean;
  staffCenterId?: string | null;
  managedCenterIds?: string[];
}
export interface StaffFilter {
  centerIds?: string[];
  isActive?: boolean;
  search?: string;
  offset: number;
  limit: number;
}
export interface CreateStaffInput {
  id?: string;
  email: string;
  name: string;
  phone?: string | null;
  passwordHash: string | null;
  mustChangePassword?: boolean;
  centerId: string;
}
export interface UpdateStaffPatch {
  name?: string;
  phone?: string | null;
  isActive?: boolean;
}
export interface ProvisionPartnerInput {
  id?: string;
  email: string;
  name: string;
  phone?: string | null;
  centerId: string;
  passwordHash: string | null;
  mustChangePassword?: boolean;
}
export interface ProvisionPartnerResult {
  user: DirectoryUser;
  created: boolean;
}
export interface UserFilter {
  role?: UserRole;
  isActive?: boolean;
  search?: string;
  offset: number;
  limit: number;
}
export interface DirectoryEntry {
  userId: string;
  displayName: string | null;
  role: UserRole;
  isActive: boolean;
}
export interface DirectoryPageFilter {
  role?: UserRole;
  isActive?: boolean;
  /** Return users whose id sorts strictly after this id. */
  afterId?: string;
  limit: number;
}
export interface ManagementStore {
  byId(id: string): Promise<AuthUser | null>;
  byEmail?(email: string): Promise<AuthUser | null>;
  profile(id: string): Promise<DirectoryUser | null>;
  updateProfile(
    id: string,
    patch: {
      name?: string;
      phone?: string | null;
      avatarFileId?: string | null;
      avatarUrl?: string | null;
    },
  ): Promise<DirectoryUser>;
  list(filter: UserFilter): Promise<{ users: DirectoryUser[]; total: number }>;
  /** Keyset page ordered by id ascending; may return up to `limit` rows. */
  directory(filter: DirectoryPageFilter): Promise<DirectoryEntry[]>;
  changeUser(
    actorId: string,
    userId: string,
    patch: { role?: UserRole; isActive?: boolean },
    reason: string,
    correlationId?: string,
  ): Promise<DirectoryUser | null>;
  assign(
    actorId: string,
    assignment: { userId: string; centerId: string; active: boolean },
  ): Promise<boolean>;
  listStaff?(
    filter: StaffFilter,
  ): Promise<{ items: DirectoryUser[]; total: number }>;
  createStaff?(
    actorId: string,
    input: CreateStaffInput,
    correlationId?: string,
  ): Promise<DirectoryUser | null>;
  updateStaff?(
    actorId: string,
    userId: string,
    patch: UpdateStaffPatch,
    reason: string,
    correlationId?: string,
  ): Promise<DirectoryUser | null>;
  provisionPartnerManager?(
    actorId: string,
    input: ProvisionPartnerInput,
    correlationId?: string,
  ): Promise<ProvisionPartnerResult | "CONFLICT">;
}

const roles = ["user", "staff", "center_manager", "super_admin"];
const DIRECTORY_DEFAULT_LIMIT = 100;
const DIRECTORY_MAX_LIMIT = 500;
const validPhone = (phone: unknown): phone is string | null =>
  phone === null ||
  (typeof phone === "string" &&
    phone.length <= 32 &&
    /^\+?[0-9 ()-]{3,32}$/.test(phone));

/** Opaque cursor for the internal directory: base64url of the last user id. */
export function encodeDirectoryCursor(userId: string) {
  return Buffer.from(userId, "utf8").toString("base64url");
}
function decodeDirectoryCursor(cursor: string): string | null {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(cursor)) return null;
  const id = Buffer.from(cursor, "base64url").toString("utf8");
  return uuidPattern.test(id) ? id.toLowerCase() : null;
}
function validBody(body: unknown, allowed: string[]) {
  return (
    body !== null &&
    typeof body === "object" &&
    !Array.isArray(body) &&
    Object.keys(body).length > 0 &&
    Object.keys(body).every((key) => allowed.includes(key))
  );
}
function validReason(reason: unknown): reason is string {
  return (
    typeof reason === "string" &&
    reason.trim().length > 0 &&
    reason.length <= 1000
  );
}

function generateTemporaryPassword(length = 12): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%^&*";
  const all = upper + lower + digits + symbols;
  const bytes = randomBytes(length + 4);
  const chars = [
    upper[bytes[0] % upper.length],
    lower[bytes[1] % lower.length],
    digits[bytes[2] % digits.length],
    symbols[bytes[3] % symbols.length],
  ];
  for (let i = chars.length; i < length; i += 1) {
    chars.push(all[bytes[i] % all.length]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = bytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export function managementRouter(
  store: ManagementStore,
  config: IdentityConfig,
  notifyDemotion?: (
    email: string,
    role: UserRole,
    reason: string,
  ) => Promise<boolean>,
  onAccountChanged?: (userId: string) => Promise<void>,
  keycloakAdmin?: KeycloakAdminClient,
  ensureUser?: EnsureExternalUser,
) {
  const router = Router();
  const userAccess = requireUser(config, store.byId, false, ensureUser);
  const adminAccess = requireUser(config, store.byId, true, ensureUser);
  const managerOrAdminAccess: RequestHandler = (req, res, next) =>
    userAccess(req, res, () => {
      const actor = res.locals.actor as AuthUser;
      if (actor.role !== "center_manager" && actor.role !== "super_admin") {
        res.status(403).json({
          message: "Chỉ quản lý trung tâm hoặc quản trị viên được phép thao tác",
        });
        return;
      }
      next();
    });
  router.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  router.get("/api/v1/me", userAccess, async (_req, res) => {
    res.json({ profile: await store.profile(res.locals.actor.id) });
  });
  router.patch("/api/v1/me", userAccess, async (req, res) => {
    const body = req.body;
    if (
      !validBody(body, ["name", "phone", "avatarFileId", "avatarUrl"]) ||
      (body.name !== undefined &&
        (typeof body.name !== "string" ||
          !body.name.trim() ||
          body.name.trim().length > 150)) ||
      (body.phone !== undefined &&
        body.phone !== null &&
        (typeof body.phone !== "string" ||
          body.phone.length > 32 ||
          !/^\+?[0-9 ()-]{3,32}$/.test(body.phone))) ||
      (body.avatarFileId !== undefined &&
        body.avatarFileId !== null &&
        (typeof body.avatarFileId !== "string" ||
          !body.avatarFileId.trim() ||
          body.avatarFileId.trim().length > 128)) ||
      (body.avatarUrl !== undefined &&
        body.avatarUrl !== null &&
        (typeof body.avatarUrl !== "string" ||
          !body.avatarUrl.trim() ||
          body.avatarUrl.trim().length > 1024 ||
          !/^https?:\/\/\S+$/i.test(body.avatarUrl.trim())))
    ) {
      res.status(400).json({
        message: "Chỉ được cập nhật họ tên, số điện thoại và ảnh đại diện hợp lệ",
      });
      return;
    }
    res.json({
      profile: await store.updateProfile(res.locals.actor.id, {
        ...(body.name !== undefined ? { name: body.name.trim() } : {}),
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        ...(body.avatarFileId !== undefined
          ? {
              avatarFileId:
                body.avatarFileId === null ? null : body.avatarFileId.trim(),
            }
          : {}),
        ...(body.avatarUrl !== undefined
          ? {
              avatarUrl:
                body.avatarUrl === null ? null : body.avatarUrl.trim(),
            }
          : {}),
      }),
    });
  });
  router.get("/api/v1/users", adminAccess, async (req, res) => {
    const { role, isActive, search, offset = "0", limit = "20" } = req.query;
    if (
      Object.keys(req.query).some(
        (key) =>
          !["role", "isActive", "search", "offset", "limit"].includes(key),
      ) ||
      (role !== undefined &&
        (typeof role !== "string" || !roles.includes(role))) ||
      (isActive !== undefined && isActive !== "true" && isActive !== "false") ||
      (search !== undefined &&
        (typeof search !== "string" || search.length > 150)) ||
      typeof offset !== "string" ||
      !/^\d{1,7}$/.test(offset) ||
      typeof limit !== "string" ||
      !/^\d{1,3}$/.test(limit) ||
      Number(limit) < 1 ||
      Number(limit) > 100
    ) {
      res.status(400).json({ message: "Bộ lọc không hợp lệ" });
      return;
    }
    res.json(
      await store.list({
        role: role as UserRole | undefined,
        isActive: isActive === undefined ? undefined : isActive === "true",
        search: search as string | undefined,
        offset: Number(offset),
        limit: Number(limit),
      }),
    );
  });
  router.patch(
    "/api/v1/users/:userId/status",
    adminAccess,
    async (req, res) => {
      if (
        typeof req.params.userId !== "string" ||
        !uuidPattern.test(req.params.userId) ||
        !validBody(req.body, ["isActive", "reason"]) ||
        typeof req.body.isActive !== "boolean" ||
        !validReason(req.body.reason)
      ) {
        res.status(400).json({ message: "Trạng thái và lý do không hợp lệ" });
        return;
      }
      const user = await store.changeUser(
        res.locals.actor.id,
        req.params.userId,
        { isActive: req.body.isActive },
        req.body.reason.trim(),
        req.get("x-request-id"),
      );
      if (!user) {
        res.status(404).json({ message: "Không tìm thấy tài khoản" });
        return;
      }
      if (keycloakAdmin) {
        await keycloakAdmin.setUserEnabled(user.userId, req.body.isActive).catch(() => undefined);
        if (!req.body.isActive) {
          await keycloakAdmin.logoutUserSessions(user.userId).catch(() => undefined);
        }
      }
      await onAccountChanged?.(req.params.userId).catch(() => undefined);
      res.json(user);
    },
  );
  router.put("/api/v1/users/:userId/role", adminAccess, async (req, res) => {
    if (
      typeof req.params.userId !== "string" ||
      !uuidPattern.test(req.params.userId) ||
      !validBody(req.body, ["role", "reason"]) ||
      !roles.includes(req.body.role) ||
      !validReason(req.body.reason)
    ) {
      res.status(400).json({ message: "Vai trò và lý do không hợp lệ" });
      return;
    }
    if (req.params.userId === res.locals.actor.id) {
      res.status(403).json({ message: "Không thể tự thay đổi vai trò" });
      return;
    }
    const before = await store.profile(req.params.userId);
    if (!before) {
      res.status(404).json({ message: "Không tìm thấy tài khoản" });
      return;
    }
    // Announce the pending withdrawal before committing it, without requiring receipt/read confirmation.
    const noticeRequired =
      before.role === "center_manager" && req.body.role !== "center_manager";
    const notificationEmailSent = noticeRequired
      ? ((await notifyDemotion?.(
          before.email,
          req.body.role,
          req.body.reason.trim(),
        ).catch(() => false)) ?? false)
      : undefined;
    const user = await store.changeUser(
      res.locals.actor.id,
      req.params.userId,
      { role: req.body.role },
      req.body.reason.trim(),
      req.get("x-request-id"),
    );
    if (!user) {
      res.status(404).json({ message: "Không tìm thấy tài khoản" });
      return;
    }
    if (keycloakAdmin) {
      await keycloakAdmin.setRealmRole(user.userId, req.body.role).catch(() => undefined);
      await keycloakAdmin.logoutUserSessions(user.userId).catch(() => undefined);
    }
    await onAccountChanged?.(req.params.userId).catch(() => undefined);
    res.json({ ...user, ...(noticeRequired ? { notificationEmailSent } : {}) });
  });
  router.put("/api/v1/center-assignments", adminAccess, async (req, res) => {
    const body = req.body;
    if (
      !validBody(body, ["userId", "centerId", "active"]) ||
      typeof body.userId !== "string" ||
      !uuidPattern.test(body.userId) ||
      typeof body.centerId !== "string" ||
      !uuidPattern.test(body.centerId) ||
      typeof body.active !== "boolean"
    ) {
      res.status(400).json({ message: "Thông tin phân công không hợp lệ" });
      return;
    }
    if (!(await store.assign(res.locals.actor.id, body))) {
      res.status(409).json({
        message: "Tài khoản phải đang hoạt động và có vai trò center_manager",
      });
      return;
    }
    await onAccountChanged?.(body.userId).catch(() => undefined);
    res.json(body);
  });

  router.get("/api/v1/centers/mine", userAccess, async (_req, res) => {
    const actor = res.locals.actor as AuthUser;
    if (actor.role === "user") {
      res.status(403).json({
        message: "Tài khoản người chơi không thuộc phân hệ quản lý sân",
      });
      return;
    }
    const profile = await store.profile(actor.id);
    res.json({
      role: actor.role,
      managedCenterIds: profile?.managedCenterIds ?? [],
      staffCenterId:
        profile?.staffCenterId ??
        (actor.staffAssignment?.active ? actor.staffAssignment.centerId : null),
    });
  });

  router.get("/api/v1/staff", managerOrAdminAccess, async (req, res) => {
    const actor = res.locals.actor as AuthUser;
    const { centerId, isActive, search, offset = "0", limit = "20" } = req.query;
    if (
      Object.keys(req.query).some(
        (key) =>
          !["centerId", "isActive", "search", "offset", "limit"].includes(key),
      ) ||
      (centerId !== undefined &&
        (typeof centerId !== "string" || !uuidPattern.test(centerId))) ||
      (isActive !== undefined && isActive !== "true" && isActive !== "false") ||
      (search !== undefined &&
        (typeof search !== "string" || search.length > 150)) ||
      typeof offset !== "string" ||
      !/^\d{1,7}$/.test(offset) ||
      typeof limit !== "string" ||
      !/^\d{1,3}$/.test(limit) ||
      Number(limit) < 1 ||
      Number(limit) > 100
    ) {
      res.status(400).json({ message: "Bộ lọc nhân viên không hợp lệ" });
      return;
    }
    let centerIds: string[] | undefined = centerId ? [centerId] : undefined;
    if (actor.role === "center_manager") {
      const profile = await store.profile(actor.id);
      const managed = profile?.managedCenterIds ?? [];
      if (centerId && !managed.includes(centerId)) {
        res.status(403).json({
          message: "Bạn không có quyền quản lý nhân viên của cụm sân này",
        });
        return;
      }
      centerIds = centerId ? [centerId] : managed;
    }
    if (!store.listStaff) {
      res.status(501).json({ message: "Chức năng nhân viên chưa khả dụng" });
      return;
    }
    res.json(
      await store.listStaff({
        centerIds,
        isActive: isActive === undefined ? undefined : isActive === "true",
        search: search as string | undefined,
        offset: Number(offset),
        limit: Number(limit),
      }),
    );
  });

  router.post("/api/v1/staff", managerOrAdminAccess, async (req, res) => {
    const actor = res.locals.actor as AuthUser;
    const body = req.body;
    if (
      !validBody(body, ["email", "name", "phone", "password", "centerId"])
    ) {
      res.status(400).json({ message: "Thông tin nhân viên không hợp lệ" });
      return;
    }
    const email = normalizeEmailAddress(body.email);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const password = body.password;
    const centerId = body.centerId;
    if (
      !email ||
      !name ||
      name.length > 150 ||
      (body.phone !== undefined && !validPhone(body.phone)) ||
      typeof password !== "string" ||
      [...password].length < 8 ||
      Buffer.byteLength(password, "utf8") > 72 ||
      /\s/.test(password) ||
      typeof centerId !== "string" ||
      !uuidPattern.test(centerId)
    ) {
      res.status(400).json({
        message:
          "Vui lòng nhập đầy đủ email, họ tên, centerId hợp lệ và mật khẩu từ 8–72 ký tự",
      });
      return;
    }
    if (actor.role === "center_manager") {
      const profile = await store.profile(actor.id);
      const managed = profile?.managedCenterIds ?? [];
      if (!managed.includes(centerId)) {
        res.status(403).json({
          message: "Bạn không quản lý cụm sân này",
        });
        return;
      }
    }
    if (!store.createStaff) {
      res.status(501).json({ message: "Chức năng tạo nhân viên chưa khả dụng" });
      return;
    }
    let kcUserId: string | undefined;
    if (keycloakAdmin) {
      const existing = await store.byEmail?.(email);
      if (existing) {
        res.status(409).json({ message: "Email đã được đăng ký" });
        return;
      }
      const createdKc = await keycloakAdmin.createUser({
        email,
        name,
        password,
        role: "staff",
        mustChangePassword: true,
      });
      if (!createdKc) {
        res.status(409).json({ message: "Email đã được đăng ký" });
        return;
      }
      kcUserId = createdKc;
    }
    const created = await store.createStaff(
      actor.id,
      {
        ...(kcUserId ? { id: kcUserId } : {}),
        email,
        name,
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        passwordHash: keycloakAdmin ? null : await hash(password, 12),
        mustChangePassword: !keycloakAdmin,
        centerId,
      },
      req.get("x-request-id"),
    );
    if (!created) {
      res.status(409).json({ message: "Email đã được đăng ký" });
      return;
    }
    await onAccountChanged?.(created.userId).catch(() => undefined);
    res.status(201).json({ staff: created });
  });

  router.patch(
    "/api/v1/staff/:userId",
    managerOrAdminAccess,
    async (req, res) => {
      const actor = res.locals.actor as AuthUser;
      const targetId = req.params.userId;
      const body = req.body;
      if (
        typeof targetId !== "string" ||
        !uuidPattern.test(targetId) ||
        !validBody(body, ["name", "phone", "isActive", "reason"]) ||
        (body.name !== undefined &&
          (typeof body.name !== "string" ||
            !body.name.trim() ||
            body.name.trim().length > 150)) ||
        (body.phone !== undefined && !validPhone(body.phone)) ||
        (body.isActive !== undefined && typeof body.isActive !== "boolean") ||
        (body.isActive !== undefined && !validReason(body.reason)) ||
        (body.reason !== undefined && !validReason(body.reason))
      ) {
        res.status(400).json({ message: "Thông tin cập nhật nhân viên không hợp lệ" });
        return;
      }
      if (
        body.name === undefined &&
        body.phone === undefined &&
        body.isActive === undefined
      ) {
        res.status(400).json({ message: "Cần ít nhất một trường cần cập nhật" });
        return;
      }
      const target = await store.profile(targetId);
      if (!target) {
        res.status(404).json({ message: "Không tìm thấy nhân viên" });
        return;
      }
      if (target.role !== "staff") {
        res.status(409).json({ message: "Tài khoản này không phải nhân viên trực sân" });
        return;
      }
      if (actor.role === "center_manager") {
        const actorProfile = await store.profile(actor.id);
        const managed = actorProfile?.managedCenterIds ?? [];
        if (!target.staffCenterId || !managed.includes(target.staffCenterId)) {
          res.status(403).json({
            message: "Bạn không có quyền quản lý nhân viên của cụm sân này",
          });
          return;
        }
      }
      if (!store.updateStaff) {
        res.status(501).json({ message: "Chức năng cập nhật nhân viên chưa khả dụng" });
        return;
      }
      const reason =
        typeof body.reason === "string" && body.reason.trim()
          ? body.reason.trim()
          : "Cập nhật thông tin nhân viên";
      const updated = await store.updateStaff(
        actor.id,
        targetId,
        {
          ...(body.name !== undefined ? { name: body.name.trim() } : {}),
          ...(body.phone !== undefined ? { phone: body.phone } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        },
        reason,
        req.get("x-request-id"),
      );
      if (!updated) {
        res.status(404).json({ message: "Không tìm thấy nhân viên" });
        return;
      }
      if (keycloakAdmin && body.isActive !== undefined) {
        await keycloakAdmin.setUserEnabled(targetId, body.isActive).catch(() => undefined);
        if (!body.isActive) {
          await keycloakAdmin.logoutUserSessions(targetId).catch(() => undefined);
        }
      }
      await onAccountChanged?.(targetId).catch(() => undefined);
      res.json({ staff: updated });
    },
  );
  router.post("/api/v1/partners/provision", adminAccess, async (req, res) => {
    const actor = res.locals.actor as AuthUser;
    const body = req.body;
    if (!validBody(body, ["email", "name", "phone", "centerId"])) {
      res.status(400).json({ message: "Thông tin cấp tài khoản đối tác không hợp lệ" });
      return;
    }
    const email = normalizeEmailAddress(body.email);
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const centerId = body.centerId;
    if (
      !email ||
      !name ||
      name.length > 150 ||
      (body.phone !== undefined && !validPhone(body.phone)) ||
      typeof centerId !== "string" ||
      !uuidPattern.test(centerId)
    ) {
      res.status(400).json({
        message: "Vui lòng cung cấp email, họ tên và centerId hợp lệ",
      });
      return;
    }
    if (!store.provisionPartnerManager) {
      res.status(501).json({ message: "Chức năng cấp tài khoản đối tác chưa khả dụng" });
      return;
    }
    const temporaryPassword = generateTemporaryPassword(12);
    let kcPartnerId: string | undefined;
    if (keycloakAdmin) {
      const existingLocal = await store.byEmail?.(email);
      if (existingLocal) {
        if (existingLocal.role !== "center_manager" || !existingLocal.isActive) {
          res.status(409).json({
            message:
              "Email này đã thuộc một tài khoản khác (không phải center_manager đang hoạt động)",
          });
          return;
        }
      } else {
        const createdKc = await keycloakAdmin.createUser({
          email,
          name,
          password: temporaryPassword,
          role: "center_manager",
          mustChangePassword: true,
        });
        if (!createdKc) {
          res.status(409).json({
            message: "Email này đã tồn tại trên hệ thống xác thực",
          });
          return;
        }
        kcPartnerId = createdKc;
      }
    }
    const result = await store.provisionPartnerManager(
      actor.id,
      {
        ...(kcPartnerId ? { id: kcPartnerId } : {}),
        email,
        name,
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        centerId,
        passwordHash: keycloakAdmin ? null : await hash(temporaryPassword, 10),
        mustChangePassword: !keycloakAdmin,
      },
      req.get("x-request-id"),
    );
    if (result === "CONFLICT") {
      res.status(409).json({
        message:
          "Email này đã thuộc một tài khoản khác (không phải center_manager đang hoạt động)",
      });
      return;
    }
    await onAccountChanged?.(result.user.userId).catch(() => undefined);
    if (result.created) {
      res.status(201).json({
        user: result.user,
        temporaryPassword,
        created: true,
      });
      return;
    }
    res.status(200).json({
      user: result.user,
      temporaryPassword: null,
      created: false,
    });
  });
  const verifyM2m = createM2mJwtVerifier({
    ...verifierSource(config),
    issuer: config.issuer,
    audience: M2M_AUDIENCES.identity,
  });
  const m2mAccess =
    (scope: string): RequestHandler =>
    async (req, res, next) => {
      try {
        await requireM2m(req.get("authorization"), verifyM2m, scope);
      } catch (error) {
        if (!(error instanceof M2mAuthorizationError)) throw error;
        res.status(error.status).json({ message: error.message });
        return;
      }
      next();
    };
  // Recipient lookups for notification-service. No email here: contact
  // details are only served one user at a time under a separate scope.
  router.get(
    "/internal/identity/users",
    m2mAccess(M2M_SCOPES.identityUsersDirectoryRead),
    async (req, res) => {
      const { role, isActive, cursor, limit } = req.query;
      const afterId =
        typeof cursor === "string" ? decodeDirectoryCursor(cursor) : undefined;
      if (
        Object.keys(req.query).some(
          (key) => !["role", "isActive", "cursor", "limit"].includes(key),
        ) ||
        (role !== undefined &&
          (typeof role !== "string" || !roles.includes(role))) ||
        (isActive !== undefined &&
          isActive !== "true" &&
          isActive !== "false") ||
        (cursor !== undefined && !afterId) ||
        (limit !== undefined &&
          (typeof limit !== "string" ||
            !/^\d{1,3}$/.test(limit) ||
            Number(limit) < 1 ||
            Number(limit) > DIRECTORY_MAX_LIMIT))
      ) {
        res.status(400).json({ message: "Bộ lọc không hợp lệ" });
        return;
      }
      const pageSize =
        limit === undefined ? DIRECTORY_DEFAULT_LIMIT : Number(limit);
      const rows = await store.directory({
        role: role as UserRole | undefined,
        isActive: isActive === undefined ? undefined : isActive === "true",
        afterId: afterId ?? undefined,
        limit: pageSize + 1,
      });
      const items = rows.slice(0, pageSize).map((user) => ({
        userId: user.userId,
        displayName: user.displayName,
        role: user.role,
        isActive: user.isActive,
      }));
      res.json({
        items,
        nextCursor:
          rows.length > pageSize
            ? encodeDirectoryCursor(items[items.length - 1].userId)
            : null,
      });
    },
  );
  router.get(
    "/internal/identity/users/:userId/contact",
    m2mAccess(M2M_SCOPES.identityUsersContactRead),
    async (req, res) => {
      const id = req.params.userId;
      if (typeof id !== "string" || !uuidPattern.test(id)) {
        res.status(400).json({ message: "User ID không hợp lệ" });
        return;
      }
      const user = await store.profile(id);
      if (!user) {
        res.status(404).json({ message: "Không tìm thấy tài khoản" });
        return;
      }
      res.json({
        userId: user.userId,
        email: user.email,
        displayName: user.name,
        isActive: user.isActive,
        isVerified: user.isVerified,
      });
    },
  );
  router.get("/internal/identity/users/:userId", async (req, res) => {
    try {
      await requireM2m(req.get("authorization"), verifyM2m, M2M_SCOPES.identityUsersRead);
    } catch (error) {
      if (!(error instanceof M2mAuthorizationError)) throw error;
      res.status(error.status).json({ message: error.message });
      return;
    }
    if (!uuidPattern.test(req.params.userId)) {
      res.status(400).json({ message: "User ID không hợp lệ" });
      return;
    }
    const user = await store.profile(req.params.userId);
    if (!user) {
      res.status(404).json({ message: "Không tìm thấy tài khoản" });
      return;
    }
    // Internal consumers need account state, not credentials or contact details.
    res.json({
      userId: user.userId,
      role: user.role,
      isActive: user.isActive,
      version: user.version,
      isVerified: user.isVerified,
      authVersion: user.authVersion,
      ...(user.mustChangePassword !== undefined
        ? { mustChangePassword: user.mustChangePassword }
        : {}),
      ...(user.staffCenterId !== undefined
        ? { staffCenterId: user.staffCenterId }
        : {}),
      ...(user.managedCenterIds !== undefined
        ? { managedCenterIds: user.managedCenterIds }
        : {}),
    });
  });
  return router;
}
