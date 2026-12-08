/**
 * Lookups for recipients or addresses that event payloads do not carry.
 * Each interface has an Identity/Booking Core implementation used when the
 * M2M client is configured, and a fallback that only uses local data.
 */

export const SUPER_ADMIN_DIRECTORY = Symbol("SUPER_ADMIN_DIRECTORY");
export const AUDIENCE_DIRECTORY = Symbol("AUDIENCE_DIRECTORY");
export const EMAIL_DIRECTORY = Symbol("EMAIL_DIRECTORY");
export const CENTER_DIRECTORY = Symbol("CENTER_DIRECTORY");

/**
 * super_admin recipients for moderation and payment reconciliation notices.
 * Identity (`GET /internal/identity/users?role=super_admin&isActive=true`) when
 * configured, otherwise the static `SUPER_ADMIN_USER_IDS` list.
 */
export interface SuperAdminDirectory {
  listSuperAdminUserIds(): Promise<string[]>;
}

export type TargetAudience = "ALL" | "MANAGERS" | "PLAYERS";

/** Active users targeted by a broadcast, from Identity's internal user directory. */
export interface AudienceDirectory {
  readonly configured: boolean;
  listUserIds(audience: TargetAudience): Promise<string[]>;
}

/** Why an EMAIL row is marked SKIPPED instead of being sent. */
export type EmailSkipReason = "NO_EMAIL_ADDRESS" | "USER_NOT_FOUND" | "EMAIL_NOT_VERIFIED";
export type EmailLookup = { email: string } | { skip: EmailSkipReason };

/** Email address of a recipient, from Identity's `/internal/identity/users/{id}/contact`. */
export interface EmailDirectory {
  findEmail(userId: string): Promise<EmailLookup>;
}

export interface CenterOwnership {
  centerId: string;
  managerId: string | null;
  isActive: boolean;
  isManager?: boolean;
}

/** Booking Core internal center lookups used by urgent notices. */
export interface CenterDirectory {
  readonly configured: boolean;
  ownership(centerId: string, managerId?: string): Promise<CenterOwnership | null>;
  customersOn(centerId: string, date: string): Promise<string[] | null>;
}

export class StaticSuperAdminDirectory implements SuperAdminDirectory {
  constructor(private readonly userIds: string[]) {}
  async listSuperAdminUserIds() {
    return [...this.userIds];
  }
}

export class UnconfiguredAudienceDirectory implements AudienceDirectory {
  readonly configured = false;
  async listUserIds(): Promise<string[]> {
    throw new DirectoryUnavailableError("Audience directory is not configured");
  }
}

export class NoEmailDirectory implements EmailDirectory {
  async findEmail(): Promise<EmailLookup> {
    return { skip: "NO_EMAIL_ADDRESS" };
  }
}

export class UnconfiguredCenterDirectory implements CenterDirectory {
  readonly configured = false;
  async ownership(): Promise<CenterOwnership | null> {
    throw new DirectoryUnavailableError("Booking Core client is not configured");
  }
  async customersOn(): Promise<string[] | null> {
    throw new DirectoryUnavailableError("Booking Core client is not configured");
  }
}

/** Permanent: retrying will not help until configuration changes. */
export class DirectoryUnavailableError extends Error {}

/** Transient: the dependency may recover; the caller should retry later. */
export class DependencyUnavailableError extends Error {}
