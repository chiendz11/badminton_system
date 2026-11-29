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
export { environmentVerifier } from "./jwt";
export {
  configuredM2m,
  createM2mJwtVerifier,
  createM2mTokenClient,
  M2M_AUDIENCES,
  M2M_SCOPES,
  M2M_TTL_SECONDS,
  M2mAuthorizationError,
  parseScopes,
  requireM2m,
  scopesFor,
  validClientId,
  type M2mCredentials,
} from "./m2m";
