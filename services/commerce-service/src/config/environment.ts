import {
  configuredM2m,
  JWKS_PATH,
  validateJwksUrl,
  type M2mCredentials,
} from "@badminton/auth-contracts";

export interface CommerceConfig {
  port: number;
  databaseUrl: string;
  identityUrl: string;
  identityJwksUrl: string;
  issuer: string;
  audience: string;
  redisUrl?: string;
  identityCacheTtlSeconds: number;
  metricsToken: string;
  rabbitmqUrl?: string;
  m2m?: M2mCredentials;
}

export function configuration(): CommerceConfig {
  const portRaw = Number(process.env.PORT || 3003);
  if (!Number.isInteger(portRaw) || portRaw < 1 || portRaw > 65535) {
    throw new Error("PORT không hợp lệ");
  }
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("Thiếu biến môi trường DATABASE_URL");
  }
  const identityUrl =
    process.env.IDENTITY_INTERNAL_URL?.trim() || "http://localhost:8084";
  const identityJwksUrl = validateJwksUrl(
    process.env.IDENTITY_JWKS_URL?.trim() || identityUrl + JWKS_PATH,
  );
  const ttlRaw = Number(process.env.IDENTITY_CACHE_TTL_SECONDS || 120);
  const identityCacheTtlSeconds =
    Number.isInteger(ttlRaw) && ttlRaw >= 5 && ttlRaw <= 900 ? ttlRaw : 120;
  const metricsToken = process.env.METRICS_TOKEN?.trim() || "";
  if (process.env.NODE_ENV === "production" && !metricsToken) {
    throw new Error("Production yêu cầu METRICS_TOKEN");
  }

  return {
    port: portRaw,
    databaseUrl,
    identityUrl,
    identityJwksUrl,
    issuer: process.env.JWT_ISSUER?.trim() || "badminton-identity",
    audience: process.env.JWT_AUDIENCE?.trim() || "badminton-system",
    redisUrl: process.env.REDIS_URL?.trim() || undefined,
    identityCacheTtlSeconds,
    metricsToken,
    rabbitmqUrl: process.env.RABBITMQ_URL?.trim() || undefined,
    m2m: configuredM2m(process.env),
  };
}
