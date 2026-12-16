import { createRs256Verifier, JwksUnavailable, type JwtOptions } from "./jwt";

export const M2M_AUDIENCES = {
  identity: "badminton-identity-api",
  booking: "badminton-booking-core-api",
} as const;

export const M2M_SCOPES = {
  identityUsersRead: "identity:users:read",
  identityUsersContactRead: "identity:users:contact-read",
  identityUsersDirectoryRead: "identity:users:directory-read",
  bookingOwnershipRead: "booking:centers:ownership:read",
  bookingCustomersRead: "booking:centers:customers:read",
  bookingReviewEligibilityRead: "booking:reviews:eligibility:read",
  bookingPassPostsRead: "booking:pass-posts:read",
  bookingPaymentsWrite: "booking:payments:write",
} as const;

export const M2M_TTL_SECONDS = 300;
const CLIENT_ID = /^[a-zA-Z0-9_-]{1,128}$/;

export function validClientId(value: unknown): value is string {
  return typeof value === "string" && CLIENT_ID.test(value);
}

export function scopesFor(audience: string): readonly string[] {
  if (audience === M2M_AUDIENCES.identity)
    return [
      M2M_SCOPES.identityUsersRead,
      M2M_SCOPES.identityUsersContactRead,
      M2M_SCOPES.identityUsersDirectoryRead,
    ];
  if (audience === M2M_AUDIENCES.booking)
    return [
      M2M_SCOPES.bookingOwnershipRead,
      M2M_SCOPES.bookingCustomersRead,
      M2M_SCOPES.bookingReviewEligibilityRead,
      M2M_SCOPES.bookingPassPostsRead,
      M2M_SCOPES.bookingPaymentsWrite,
    ];
  return [];
}

export function parseScopes(value: unknown): string[] {
  if (
    typeof value !== "string" ||
    value.length > 512 ||
    !/^[a-z0-9:-]+(?: [a-z0-9:-]+)*$/.test(value)
  )
    return [];
  return [...new Set(value.split(" "))];
}

export class M2mAuthorizationError extends Error {
  constructor(public readonly status: 401 | 403 | 503) {
    super(
      status === 403
        ? "Service token thiếu scope"
        : status === 503
          ? "Không thể tải khóa xác minh service"
          : "Cần service token hợp lệ",
    );
  }
}

const KEYCLOAK_TOKEN_PATH =
  /^\/realms\/[A-Za-z0-9_-]+\/protocol\/openid-connect\/token$/;

function matchesAudience(aud: unknown, expected: string): boolean {
  return aud === expected || (Array.isArray(aud) && aud.includes(expected));
}

export function createM2mJwtVerifier(options: JwtOptions) {
  if (!scopesFor(options.audience).length) throw Error("Unknown M2M audience");
  const verify = createRs256Verifier(options);
  return async (token: string) => {
    let claims;
    try {
      claims = await verify(token);
    } catch (error) {
      throw new M2mAuthorizationError(
        error instanceof JwksUnavailable ? 503 : 401,
      );
    }
    const now = Math.floor(Date.now() / 1000);
    const clientId =
      typeof claims === "object"
        ? typeof claims.client_id === "string"
          ? claims.client_id
          : typeof claims.azp === "string"
            ? claims.azp
            : claims.sub
        : undefined;
    if (
      typeof claims !== "object" ||
      claims.token_use !== "m2m" ||
      !matchesAudience(claims.aud, options.audience) ||
      !validClientId(clientId) ||
      "role" in claims ||
      "authVersion" in claims ||
      !Number.isSafeInteger(claims.iat) ||
      !Number.isSafeInteger(claims.exp) ||
      claims.iat! > now + 5 ||
      claims.exp! <= claims.iat! ||
      claims.exp! - claims.iat! > M2M_TTL_SECONDS
    )
      throw new M2mAuthorizationError(401);
    const scopes = parseScopes(claims.scope);
    if (scopes.some((scope) => !scopesFor(options.audience).includes(scope)))
      throw new M2mAuthorizationError(403);
    return { clientId, scopes };
  };
}

export async function requireM2m(
  header: string | undefined,
  verify: ReturnType<typeof createM2mJwtVerifier>,
  scope: string,
) {
  const token = /^Bearer (\S+)$/i.exec(header ?? "")?.[1];
  if (!token) throw new M2mAuthorizationError(401);
  const principal = await verify(token);
  if (!principal.scopes.includes(scope)) throw new M2mAuthorizationError(403);
  return principal;
}

export interface M2mCredentials {
  tokenUrl: string;
  clientId: string;
  clientSecret: string;
}

export function configuredM2m(
  env: NodeJS.ProcessEnv,
): M2mCredentials | undefined {
  const {
    IDENTITY_TOKEN_URL: tokenUrl,
    M2M_CLIENT_ID: clientId,
    M2M_CLIENT_SECRET: clientSecret,
  } = env;
  if (!tokenUrl && !clientId && !clientSecret) return undefined;
  if (
    !tokenUrl ||
    !validClientId(clientId) ||
    !clientSecret ||
    clientSecret.length < 32 ||
    clientSecret.length > 256
  )
    throw Error(
      "IDENTITY_TOKEN_URL, M2M_CLIENT_ID and M2M_CLIENT_SECRET must be configured together",
    );
  validateTokenUrl(tokenUrl);
  return { tokenUrl, clientId, clientSecret };
}

function validateTokenUrl(value: string): string {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    (url.pathname !== "/oauth/token" && !KEYCLOAK_TOKEN_PATH.test(url.pathname)) ||
    url.search ||
    url.hash
  )
    throw Error("IDENTITY_TOKEN_URL must be an HTTP(S) token endpoint");
  return url.href;
}

function formEncode(value: string): string {
  return new URLSearchParams({ value }).toString().slice(6);
}

export function createM2mTokenClient(
  credentials: M2mCredentials,
  audience: string,
  scope: string,
  transport: typeof fetch = fetch,
  clock = Date.now,
): () => Promise<string> {
  const tokenUrl = validateTokenUrl(credentials.tokenUrl);
  const scopes = parseScopes(scope);
  if (!scopes.length || scopes.some((s) => !scopesFor(audience).includes(s)))
    throw Error("Invalid requested service scopes");
  const basic = Buffer.from(
    formEncode(credentials.clientId) +
      ":" +
      formEncode(credentials.clientSecret),
  ).toString("base64");
  let cached: { token: string; refreshAt: number } | undefined;
  let pending: Promise<string> | undefined;

  async function requestToken() {
    const started = clock();
    const response = await transport(tokenUrl, {
      method: "POST",
      headers: {
        Authorization: "Basic " + basic,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        audience,
        scope,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(2000),
    });
    if (!response.ok) throw Error("Identity did not issue a service token");
    const value = await response.json();
    const returnedScopes = parseScopes(value?.scope);
    if (
      typeof value?.access_token !== "string" ||
      !value.access_token ||
      value.access_token.length > 8192 ||
      typeof value.token_type !== "string" ||
      value.token_type.toLowerCase() !== "bearer" ||
      !Number.isSafeInteger(value.expires_in) ||
      value.expires_in <= 0 ||
      value.expires_in > M2M_TTL_SECONDS ||
      !scopes.every((s) => returnedScopes.includes(s))
    )
      throw Error("Identity returned an invalid service token response");
    const ttl = value.expires_in * 1000;
    cached = {
      token: value.access_token,
      refreshAt: started + ttl - Math.min(30_000, ttl / 2),
    };
    return cached.token;
  }

  return async () => {
    if (cached && clock() < cached.refreshAt) return cached.token;
    pending ??= requestToken().finally(() => {
      pending = undefined;
    });
    return pending;
  };
}
