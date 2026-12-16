import { createPublicKey, type KeyObject } from "node:crypto";
import jwt from "jsonwebtoken";
import { ROLES, type Actor } from "./index";

export const JWKS_PATH = "/.well-known/jwks.json";
const KEYCLOAK_JWKS_PATH =
  /^\/realms\/[A-Za-z0-9_-]+\/protocol\/openid-connect\/certs$/;
const KID = /^[A-Za-z0-9_-]{1,128}$/;
const PUBLIC_COMPONENT = /^[A-Za-z0-9_-]+$/;
const TTL_MS = 300_000;
const REFRESH_COOLDOWN_MS = 10_000;
const MAX_JWKS_BYTES = 65_536;
const ROLE_PRIORITY = ["super_admin", "center_manager", "staff", "user"] as const;

export type PublicJwk = {
  kty: "RSA";
  use: "sig";
  alg: "RS256";
  kid: string;
  n: string;
  e: string;
};

export function validateJwksUrl(input: string): string {
  const url = new URL(input);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== JWKS_PATH && !KEYCLOAK_JWKS_PATH.test(url.pathname))
  )
    throw new Error(
      "IDENTITY_JWKS_URL must be an HTTP(S) JWKS endpoint without credentials",
    );
  return url.href;
}

export function publicJwks(document: unknown) {
  const list = (document as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(list) || list.length < 1 || list.length > 32)
    throw new Error("JWKS must contain 1–32 public keys");
  const keys = new Map<string, KeyObject>();
  const jwks: PublicJwk[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") throw new Error("Invalid JWK");
    const { kty, use, alg, kid, n, e } = entry;
    if (["d", "p", "q", "dp", "dq", "qi", "oth"].some((field) => field in entry)) {
      throw new Error("Invalid RSA public JWK");
    }
    // Keycloak publishes encryption keys (use: "enc", alg: "RSA-OAEP") alongside RS256 signing keys.
    if (kty === "RSA" && use === "enc") {
      continue;
    }
    if (
      kty !== "RSA" ||
      use !== "sig" ||
      alg !== "RS256" ||
      typeof kid !== "string" ||
      !KID.test(kid) ||
      keys.has(kid) ||
      typeof n !== "string" ||
      n.length > 1400 ||
      !PUBLIC_COMPONENT.test(n) ||
      typeof e !== "string" ||
      e.length > 16 ||
      !PUBLIC_COMPONENT.test(e)
    )
      throw new Error("Invalid RSA public JWK");
    const key = createPublicKey({ key: { kty, n, e }, format: "jwk" });
    if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048)
      throw new Error("RSA keys must be at least 2048 bits");
    keys.set(kid, key);
    jwks.push({ kty, use, alg, kid, n, e });
  }
  if (keys.size < 1) {
    throw new Error("JWKS must contain at least one RS256 signing key");
  }
  return { keys, jwks: { keys: jwks } };
}

export class JwksUnavailable extends Error {
  constructor() {
    super("Không thể tải khóa công khai của Identity");
  }
}

export type VerifyUserJwt = (token: string) => Promise<Actor>;
export type JwtOptions = { issuer: string; audience: string; clock?: () => number } & (
  { url: string; transport?: typeof fetch } | { jwks: unknown }
);

export function createRs256Verifier(options: JwtOptions) {
  const now = options.clock ?? Date.now;
  const staticKeys =
    "jwks" in options ? publicJwks(options.jwks).keys : undefined;
  const url = "url" in options ? validateJwksUrl(options.url) : undefined;
  const transport =
    ("transport" in options ? options.transport : undefined) ?? fetch;
  let remoteKeys = new Map<string, KeyObject>();
  let expiresAt = 0;
  let retryAt = 0;
  let pending: Promise<void> | undefined;
  let refreshFailed = false;

  async function refresh() {
    if (pending) return pending;
    if (now() < retryAt) {
      if (refreshFailed || expiresAt <= now()) throw new JwksUnavailable();
      return;
    }
    retryAt = now() + REFRESH_COOLDOWN_MS;
    pending = Promise.resolve().then(async () => {
      try {
        const response = await transport(url!, {
          redirect: "error",
          signal: AbortSignal.timeout(3000),
          headers: { Accept: "application/json", "Cache-Control": "no-cache" },
        });
        if (
          !response.ok ||
          Number(response.headers.get("content-length")) > MAX_JWKS_BYTES
        )
          throw new JwksUnavailable();
        const body = await response.text();
        if (Buffer.byteLength(body) > MAX_JWKS_BYTES)
          throw new JwksUnavailable();
        remoteKeys = publicJwks(JSON.parse(body)).keys;
        expiresAt = now() + TTL_MS;
        refreshFailed = false;
      } catch {
        refreshFailed = true;
        throw new JwksUnavailable();
      } finally {
        pending = undefined;
      }
    });
    return pending;
  }

  return async (token: string) => {
    if (token.length > 8192) throw new Error("Invalid token");
    const header = jwt.decode(token, { complete: true })?.header;
    if (
      header?.alg !== "RS256" ||
      typeof header.kid !== "string" ||
      !KID.test(header.kid)
    )
      throw new Error("Invalid token header");

    if (!staticKeys && (expiresAt <= now() || !remoteKeys.has(header.kid)))
      await refresh();
    const key = (staticKeys ?? remoteKeys).get(header.kid);
    if (!key) throw new Error("Unknown signing key");
    return jwt.verify(token, key, {
      algorithms: ["RS256"],
      issuer: options.issuer,
      audience: options.audience,
    });
  };
}

function matchesAudience(aud: unknown, expected: string): boolean {
  return aud === expected || (Array.isArray(aud) && aud.includes(expected));
}

function resolveUserRole(claims: jwt.JwtPayload): (typeof ROLES)[number] | undefined {
  if (claims.role !== undefined) {
    return typeof claims.role === "string" &&
      (ROLES as readonly string[]).includes(claims.role)
      ? (claims.role as (typeof ROLES)[number])
      : undefined;
  }
  const realmAccess = claims.realm_access as { roles?: unknown } | undefined;
  if (
    realmAccess !== undefined &&
    realmAccess !== null &&
    typeof realmAccess === "object" &&
    Array.isArray(realmAccess.roles)
  ) {
    const realmRoles = realmAccess.roles;
    return ROLE_PRIORITY.find((candidate) => realmRoles.includes(candidate)) ?? "user";
  }
  return undefined;
}

export function createUserJwtVerifier(options: JwtOptions): VerifyUserJwt {
  const verify = createRs256Verifier(options);
  return async (token) => {
    const claims = await verify(token);
    const role = typeof claims === "object" ? resolveUserRole(claims) : undefined;
    const hasRealmAccess =
      typeof claims === "object" &&
      claims.realm_access !== undefined &&
      claims.realm_access !== null;
    const rawAuthVersion =
      typeof claims === "object" && claims.authVersion === undefined && hasRealmAccess
        ? 0
        : typeof claims === "object"
          ? claims.authVersion
          : undefined;
    if (
      typeof claims !== "object" ||
      (claims.token_use !== undefined && claims.token_use !== "user") ||
      !matchesAudience(claims.aud, options.audience) ||
      typeof claims.sub !== "string" ||
      claims.sub.length < 1 ||
      claims.sub.length > 128 ||
      !role ||
      !Number.isSafeInteger(claims.exp) ||
      !Number.isSafeInteger(rawAuthVersion) ||
      rawAuthVersion < 0 ||
      (claims.loyaltyPoints !== undefined &&
        (!Number.isSafeInteger(claims.loyaltyPoints) ||
          claims.loyaltyPoints < 0))
    )
      throw new Error("Invalid token claims");
    const displayName =
      typeof claims.name === "string" && claims.name.trim()
        ? claims.name.slice(0, 150)
        : typeof claims.preferred_username === "string" && claims.preferred_username.trim()
          ? claims.preferred_username.slice(0, 150)
          : typeof claims.email === "string" && claims.email.trim()
            ? claims.email.slice(0, 150)
            : claims.sub;
    return {
      userId: claims.sub,
      role,
      name: displayName,
      ...(typeof claims.email === "string" ? { email: claims.email } : {}),
      authVersion: rawAuthVersion,
      loyaltyPoints: claims.loyaltyPoints ?? 0,
    };
  };
}

// NestJS services reuse one cache per process. Static keys are available only to tests.
export function environmentVerifier<T>(create: (options: JwtOptions) => (token: string) => Promise<T>, targetAudience?: string) {
  let verify: (token: string) => Promise<T>;
  let configuration: string;
  return (token: string) => {
    const issuer = process.env.JWT_ISSUER || "badminton-identity";
    const audience = targetAudience ?? (process.env.JWT_AUDIENCE || "badminton-system");
    const staticJson =
      process.env.NODE_ENV === "test"
        ? process.env.IDENTITY_TEST_JWKS
        : undefined;
    const url =
      process.env.IDENTITY_JWKS_URL || "http://localhost:8084" + JWKS_PATH;
    const key = JSON.stringify([issuer, audience, url, staticJson]);
    if (configuration !== key) {
      verify = staticJson
        ? create({
            issuer,
            audience,
            jwks: JSON.parse(staticJson),
          })
        : create({ issuer, audience, url });
      configuration = key;
    }
    return verify(token);
  };
}

export function environmentJwtVerifier(): VerifyUserJwt {
  return environmentVerifier(createUserJwtVerifier);
}
