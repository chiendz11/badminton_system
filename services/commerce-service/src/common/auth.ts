import type { NextFunction, Request, Response } from "express";
import {
  assertCurrentAccount,
  IdentityLookupError,
  type Actor,
  type IdentityAccount,
  type Role,
  type VerifyUserJwt,
} from "@badminton/auth-contracts";
import { badRequest, forbidden, unauthorized } from "./errors";

export interface AuthenticatedActor extends Actor {
  staffCenterId: string | null;
  managedCenterIds: string[];
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor?: AuthenticatedActor;
      requestId: string;
    }
  }
}

export function createAuthenticateMiddleware(
  verify: VerifyUserJwt,
  lookup: (userId: string) => Promise<IdentityAccount>,
) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      return next(unauthorized("Thiếu Bearer token"));
    }
    const token = header.slice(7).trim();
    if (!token) return next(unauthorized("Token rỗng"));

    let jwtActor: Actor;
    try {
      jwtActor = await verify(token);
    } catch {
      return next(unauthorized("Token không hợp lệ hoặc đã hết hạn"));
    }

    let account: IdentityAccount;
    try {
      account = await lookup(jwtActor.userId);
      assertCurrentAccount(account, jwtActor.role, jwtActor.authVersion);
    } catch (error) {
      if (error instanceof IdentityLookupError) {
        return next(
          error.status === 401
            ? unauthorized(error.message)
            : new (await import("./errors")).AppError(503, error.message, "IDENTITY_UNAVAILABLE"),
        );
      }
      return next(unauthorized("Phiên đăng nhập không còn hiệu lực"));
    }

    if (account.mustChangePassword) {
      return next(
        forbidden("Vui lòng đổi mật khẩu lần đầu trước khi tiếp tục"),
      );
    }

    req.actor = {
      ...jwtActor,
      staffCenterId: account.staffCenterId ?? null,
      managedCenterIds: account.managedCenterIds ?? [],
    };
    return next();
  };
}

export function requireActor(req: Request): AuthenticatedActor {
  if (!req.actor) throw unauthorized("Chưa xác thực người dùng");
  return req.actor;
}

export function assertRoles(actor: AuthenticatedActor, allowed: readonly Role[]) {
  if (!allowed.includes(actor.role)) {
    throw forbidden("Vai trò hiện tại không được phép thực hiện thao tác này");
  }
}

export function assertCenterAccess(
  actor: AuthenticatedActor,
  centerId: string,
  allowed: readonly Role[],
) {
  assertRoles(actor, allowed);
  if (actor.role === "super_admin") return;
  if (actor.role === "staff") {
    if (!actor.staffCenterId || actor.staffCenterId !== centerId) {
      throw forbidden("Nhân viên chỉ được thao tác trên chi nhánh được phân công");
    }
    return;
  }
  if (actor.role === "center_manager") {
    if (!actor.managedCenterIds.includes(centerId)) {
      throw forbidden("Bạn không có quyền quản lý chi nhánh này");
    }
    return;
  }
  throw forbidden("Khách hàng không có quyền truy cập nghiệp vụ quản trị");
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function resolveAuthorizedCenters(
  actor: AuthenticatedActor,
  query: { centerId?: string; centerIds?: string },
  allowed: readonly Role[],
): string[] | null {
  assertRoles(actor, allowed);

  const requested: string[] = [];
  if (query.centerId) {
    if (!UUID_RE.test(query.centerId)) throw badRequest("centerId không hợp lệ");
    requested.push(query.centerId);
  }
  if (query.centerIds) {
    for (const part of query.centerIds.split(",")) {
      const id = part.trim();
      if (!id) continue;
      if (!UUID_RE.test(id)) throw badRequest("centerIds chứa UUID không hợp lệ");
      if (!requested.includes(id)) requested.push(id);
    }
  }

  if (actor.role === "super_admin") {
    return requested.length ? requested : null;
  }

  if (actor.role === "staff") {
    if (!actor.staffCenterId) {
      throw forbidden("Tài khoản nhân viên chưa được gán chi nhánh");
    }
    if (requested.some((id) => id !== actor.staffCenterId)) {
      throw forbidden("Nhân viên chỉ được xem dữ liệu của chi nhánh được phân công");
    }
    return [actor.staffCenterId];
  }

  if (actor.role === "center_manager") {
    const owned = actor.managedCenterIds;
    if (!owned.length) return [];
    if (!requested.length) return [...owned];
    for (const id of requested) {
      if (!owned.includes(id)) {
        throw forbidden("Bạn không có quyền truy cập chi nhánh ngoài phạm vi quản lý");
      }
    }
    return requested;
  }

  throw forbidden();
}
