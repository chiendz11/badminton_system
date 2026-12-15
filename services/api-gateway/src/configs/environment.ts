import { configuredM2m, JWKS_PATH, validateJwksUrl, type M2mCredentials } from "@badminton/auth-contracts";

export interface RateLimitConfig {
  enabled: boolean;
  windowMs: number;
  authMax: number;
  aiMax: number;
  storageMax: number;
  generalMax: number;
}

export interface GatewayConfig {
  coreUrl: string;
  identityUrl?: string;
  m2m?: M2mCredentials;
  aiUrl?: string;
  aiTimeout?: number;
  contentUrl?: string;
  contentTimeout?: number;
  socialUrl?: string;
  socialTimeout?: number;
  notificationUrl?: string;
  notificationTimeout?: number;
  storageUrl?: string;
  storageTimeout?: number;
  commerceUrl?: string;
  commerceTimeout?: number;
  redisUrl?: string;
  identityCacheTtlSeconds?: number;
  rateLimit?: RateLimitConfig;
  identityJwksUrl: string;
  issuer: string;
  audience: string;
  origins: string[];
  metricsToken: string;
  timeout: number;
  trustProxy?: number | false;
}

function parseTrustProxy(rawValue: string | undefined): number | false {
  const raw = rawValue?.trim().toLowerCase();
  if (!raw) return 1;
  if (raw === "false" || raw === "0") return false;
  const hops = Number(raw);
  if (!Number.isInteger(hops) || hops < 1 || hops > 10) {
    throw Error("TRUST_PROXY must be false or an integer between 1 and 10");
  }
  return hops;
}

function validateHttpOrigin(value: string, name: string): string {
  const url = new URL(value);

  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw Error(`${name} must be an HTTP origin`);
  }

  return url.origin;
}

function upstreamTimeout(name: string, fallback: number): number {
  const value = Number(process.env[name] || fallback);
  if (!Number.isInteger(value) || value < 100 || value > 30000) {
    throw Error(`Invalid ${name}`);
  }
  return value;
}

export function configuration(): GatewayConfig {
  const coreUrl = validateHttpOrigin(
    process.env.BOOKING_CORE_URL || "http://localhost:3000",
    "BOOKING_CORE_URL",
  );

  const identityUrl = validateHttpOrigin(
    process.env.IDENTITY_SERVICE_URL || "http://localhost:8084",
    "IDENTITY_SERVICE_URL",
  );

  const aiUrl = validateHttpOrigin(
    process.env.AI_SERVICE_URL || "http://localhost:8000",
    "AI_SERVICE_URL",
  );

  const contentUrl = validateHttpOrigin(
    process.env.CONTENT_SERVICE_URL || "http://localhost:3001",
    "CONTENT_SERVICE_URL",
  );

  const socialUrl = validateHttpOrigin(
    process.env.SOCIAL_SERVICE_URL || "http://localhost:3004",
    "SOCIAL_SERVICE_URL",
  );

  const notificationUrl = validateHttpOrigin(
    process.env.NOTIFICATION_SERVICE_URL || "http://localhost:3006",
    "NOTIFICATION_SERVICE_URL",
  );

  const storageUrl = validateHttpOrigin(
    process.env.STORAGE_SERVICE_URL || "http://localhost:3007",
    "STORAGE_SERVICE_URL",
  );

  const commerceUrl = validateHttpOrigin(
    process.env.COMMERCE_SERVICE_URL || "http://localhost:3003",
    "COMMERCE_SERVICE_URL",
  );

  const aiTimeout = Number(process.env.AI_UPSTREAM_TIMEOUT_MS || 45000);
  if (!Number.isInteger(aiTimeout) || aiTimeout < 100 || aiTimeout > 60000) {
    throw Error("Invalid AI timeout");
  }

  const contentTimeout = Number(
    process.env.CONTENT_UPSTREAM_TIMEOUT_MS || 5000,
  );

  if (
    !Number.isInteger(contentTimeout) ||
    contentTimeout < 100 ||
    contentTimeout > 30000
  ) {
    throw Error("Invalid Content timeout");
  }

  const identityJwksUrl = validateJwksUrl(process.env.IDENTITY_JWKS_URL || identityUrl + JWKS_PATH);
  const metricsToken = process.env.METRICS_TOKEN || "";
  if (process.env.NODE_ENV === "production" && !metricsToken)
    throw Error("Production needs METRICS_TOKEN");

  const timeout = Number(process.env.UPSTREAM_TIMEOUT_MS || 5000);

  if (!Number.isInteger(timeout) || timeout < 100 || timeout > 30000) {
    throw Error("Invalid upstream timeout");
  }

  const rateLimitRaw = process.env.RATE_LIMIT_ENABLED?.trim().toLowerCase();
  const rateLimitEnabled =
    rateLimitRaw === "true" || (rateLimitRaw !== "false" && process.env.NODE_ENV !== "test");
  const rateLimitPositiveInt = (name: string, fallback: number): number => {
    const raw = process.env[name];
    if (!raw?.trim()) return fallback;
    const value = Number(raw);
    if (!Number.isInteger(value) || value < 1) throw Error(`Invalid ${name}`);
    return value;
  };

  const identityCacheTtlRaw = process.env.IDENTITY_CACHE_TTL_SECONDS?.trim();
  const identityCacheTtlSeconds = identityCacheTtlRaw
    ? Number(identityCacheTtlRaw)
    : 120;
  if (
    !Number.isInteger(identityCacheTtlSeconds) ||
    identityCacheTtlSeconds < 5 ||
    identityCacheTtlSeconds > 900
  ) {
    throw Error("Invalid IDENTITY_CACHE_TTL_SECONDS");
  }

  return {
    coreUrl,
    identityUrl,
    m2m: configuredM2m(process.env),
    aiUrl,
    aiTimeout,
    contentUrl,
    contentTimeout,
    socialUrl,
    socialTimeout: upstreamTimeout("SOCIAL_UPSTREAM_TIMEOUT_MS", 5000),
    notificationUrl,
    notificationTimeout: upstreamTimeout("NOTIFICATION_UPSTREAM_TIMEOUT_MS", 5000),
    storageUrl,
    storageTimeout: upstreamTimeout("STORAGE_UPSTREAM_TIMEOUT_MS", 15000),
    commerceUrl,
    commerceTimeout: upstreamTimeout("COMMERCE_UPSTREAM_TIMEOUT_MS", 5000),
    redisUrl: process.env.REDIS_URL?.trim() || undefined,
    identityCacheTtlSeconds,
    rateLimit: {
      enabled: rateLimitEnabled,
      windowMs: rateLimitPositiveInt("RATE_LIMIT_WINDOW_MS", 60_000),
      authMax: rateLimitPositiveInt("RATE_LIMIT_AUTH_MAX", 30),
      aiMax: rateLimitPositiveInt("RATE_LIMIT_AI_MAX", 30),
      storageMax: rateLimitPositiveInt("RATE_LIMIT_STORAGE_MAX", 30),
      generalMax: rateLimitPositiveInt("RATE_LIMIT_GENERAL_MAX", 300),
    },
    identityJwksUrl,
    metricsToken,
    timeout,
    trustProxy: parseTrustProxy(process.env.TRUST_PROXY),
    issuer: process.env.JWT_ISSUER || "badminton-identity",
    audience: process.env.JWT_AUDIENCE || "badminton-system",
    origins: (process.env.CORS_ORIGINS || "").split(",").filter(Boolean),
  };
}
