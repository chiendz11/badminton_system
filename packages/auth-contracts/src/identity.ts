import { ROLES, type Role } from "./index";

export interface IdentityAccount {
  userId: string;
  role: Role;
  isActive: boolean;
  isVerified: boolean;
  authVersion: number;
  mustChangePassword?: boolean;
  staffCenterId?: string | null;
  managedCenterIds?: string[];
}

export function isValidIdentityAccount(
  value: unknown,
  expectedUserId: string,
): value is IdentityAccount {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const user = value as Record<string, unknown>;
  if (
    user.userId !== expectedUserId ||
    typeof user.role !== "string" ||
    !ROLES.includes(user.role as Role) ||
    typeof user.isActive !== "boolean" ||
    typeof user.isVerified !== "boolean" ||
    !Number.isSafeInteger(user.authVersion) ||
    (user.authVersion as number) < 0
  ) {
    return false;
  }
  if (
    user.mustChangePassword !== undefined &&
    typeof user.mustChangePassword !== "boolean"
  ) {
    return false;
  }
  if (
    user.staffCenterId !== undefined &&
    user.staffCenterId !== null &&
    typeof user.staffCenterId !== "string"
  ) {
    return false;
  }
  if (
    user.managedCenterIds !== undefined &&
    (!Array.isArray(user.managedCenterIds) ||
      !user.managedCenterIds.every((id) => typeof id === "string"))
  ) {
    return false;
  }
  return true;
}

export class IdentityLookupError extends Error {
  constructor(public readonly status: 401 | 503) {
    super(
      status === 401
        ? "Phiên đăng nhập không còn hợp lệ"
        : "Không thể xác minh tài khoản với Identity",
    );
  }
}

export async function readIdentityAccount(
  userId: string,
  origin: string | undefined,
  getToken: (() => Promise<string>) | undefined,
  transport: typeof fetch = fetch,
): Promise<IdentityAccount> {
  if (!origin || !getToken) throw new IdentityLookupError(503);
  try {
    const base = new URL(origin);
    if (
      !["http:", "https:"].includes(base.protocol) ||
      base.username ||
      base.password ||
      base.pathname !== "/" ||
      base.search ||
      base.hash
    )
      throw Error("Invalid Identity origin");
    const response = await transport(
      new URL("/internal/identity/users/" + encodeURIComponent(userId), base)
        .href,
      {
        headers: {
          Authorization: "Bearer " + await getToken(),
          "Cache-Control": "no-store",
        },
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      },
    );
    if (response.status === 404 || response.status === 400)
      throw new IdentityLookupError(401);
    if (!response.ok) throw new IdentityLookupError(503);
    const user: unknown = await response.json();
    if (!isValidIdentityAccount(user, userId)) throw new IdentityLookupError(503);
    return user;
  } catch (error) {
    if (error instanceof IdentityLookupError) throw error;
    throw new IdentityLookupError(503);
  }
}

export function assertCurrentAccount(
  account: IdentityAccount,
  role: Role,
  authVersion: number | undefined,
) {
  if (
    !account.isActive ||
    !account.isVerified ||
    account.role !== role ||
    !Number.isSafeInteger(authVersion) ||
    account.authVersion !== authVersion
  ) {
    throw new IdentityLookupError(401);
  }
}
