export const ROLES = ["user", "center_manager", "super_admin"] as const;
export type Role = (typeof ROLES)[number];
export interface Actor {
  userId: string;
  role: Role;
  name: string;
  loyaltyPoints?: number;
  authVersion?: number;
}
export {
  readIdentityAccount,
  assertCurrentAccount,
  IdentityLookupError,
  type IdentityAccount,
} from "./identity";
export {
  createUserJwtVerifier,
  environmentJwtVerifier,
  JwksUnavailable,
  JWKS_PATH,
  publicJwks,
  validateJwksUrl,
  type PublicJwk,
  type VerifyUserJwt,
} from "./jwt";
