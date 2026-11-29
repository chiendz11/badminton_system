import { createPublicKey, type KeyObject } from "node:crypto";
import jwt from "jsonwebtoken";
import { ROLES, type Actor } from "./index";

export const JWKS_PATH = "/.well-known/jwks.json";
const KID = /^[A-Za-z0-9_-]{1,128}$/;
const PUBLIC_COMPONENT = /^[A-Za-z0-9_-]+$/;
const TTL_MS = 300_000;
const REFRESH_COOLDOWN_MS = 10_000;
const MAX_JWKS_BYTES = 65_536;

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
    url.pathname !== JWKS_PATH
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
      !PUBLIC_COMPONENT.test(e) ||
      ["d", "p", "q", "dp", "dq", "qi", "oth"].some((field) => field in entry)
    )
      throw new Error("Invalid RSA public JWK");
    const key = createPublicKey({ key: { kty, n, e }, format: "jwk" });
    if ((key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048)
      throw new Error("RSA keys must be at least 2048 bits");
    keys.set(kid, key);
    jwks.push({ kty, use, alg, kid, n, e });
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

export function createUserJwtVerifier(options: JwtOptions): VerifyUserJwt {
  const verify = createRs256Verifier(options);
  return async (token) => {
    const claims = await verify(token);
    if (
      typeof claims !== "object" ||
      (claims.token_use !== undefined && claims.token_use !== "user") ||
      claims.aud !== options.audience ||
      typeof claims.sub !== "string" ||
      claims.sub.length < 1 ||
      claims.sub.length > 128 ||
      !ROLES.includes(claims.role) ||
      !Number.isSafeInteger(claims.exp) ||
      !Number.isSafeInteger(claims.authVersion) ||
      claims.authVersion < 0 ||
      (claims.loyaltyPoints !== undefined &&
        (!Number.isSafeInteger(claims.loyaltyPoints) ||
          claims.loyaltyPoints < 0))
    )
      throw new Error("Invalid token claims");
    return {
      userId: claims.sub,
      role: claims.role,
      name:
        typeof claims.name === "string"
          ? claims.name.slice(0, 150)
          : claims.sub,
      authVersion: claims.authVersion,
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
