import { scopesFor, validateJwksUrl } from "@badminton/auth-contracts";
import { loadM2mClients } from "../oauth";
import { signingKeys } from "../signing-keys";
import type { MailpitConfig } from "../mailpit";
import type { KeycloakAdminConfig } from "../keycloak-admin";

export interface IdentityConfig {
  port: number;
  databaseUrl: string;
  signing: ReturnType<typeof signingKeys>;
  jwksUrl?: string;
  keycloak?: KeycloakAdminConfig;
  legacyLocalAuthEnabled?: boolean;
  issuer: string;
  audience: string;
  secureRefreshCookie: boolean;
  trustProxy: number | false;
  mailpit?: MailpitConfig;
  metricsToken?: string;
  m2mClients?: ReturnType<typeof loadM2mClients>;
  rabbitmqUrl?: string;
  rabbitmqExchange?: string;
  redisUrl?: string;
}

function parseCookieSecure(env: NodeJS.ProcessEnv): boolean {
  const raw = env.COOKIE_SECURE?.trim().toLowerCase();
  if (!raw) return env.NODE_ENV === "production";
  if (raw === "true") return true;
  if (raw === "false") return false;
  throw Error("COOKIE_SECURE must be true or false");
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

function mailpitConfiguration(env: NodeJS.ProcessEnv): MailpitConfig | undefined {
  const origin = env.MAILPIT_URL?.trim();
  if (!origin) return undefined;

  const mailpitOrigin = new URL(origin);
  const verificationPage = new URL(
    env.EMAIL_VERIFICATION_PAGE_URL || "http://localhost:8082/verify-email",
  );
  for (const url of [mailpitOrigin, verificationPage]) {
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw Error("Mailpit and verification page URLs must use HTTP(S) without credentials");
    }
  }
  return { origin: mailpitOrigin, verificationPage };
}

function keycloakConfiguration(
  env: NodeJS.ProcessEnv,
): KeycloakAdminConfig | undefined {
  const baseUrl = env.KEYCLOAK_BASE_URL?.trim();
  const realm = env.KEYCLOAK_REALM?.trim();
  const clientId = env.KEYCLOAK_ADMIN_CLIENT_ID?.trim();
  const clientSecret = env.KEYCLOAK_ADMIN_CLIENT_SECRET?.trim();
  if (!baseUrl && !realm && !clientId && !clientSecret) return undefined;
  if (!baseUrl || !realm || !clientId || !clientSecret) {
    throw Error(
      "KEYCLOAK_BASE_URL, KEYCLOAK_REALM, KEYCLOAK_ADMIN_CLIENT_ID and KEYCLOAK_ADMIN_CLIENT_SECRET must be configured together",
    );
  }
  const parsed = new URL(baseUrl);
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw Error("KEYCLOAK_BASE_URL must be an HTTP(S) origin without credentials");
  }
  return {
    baseUrl: parsed.origin + parsed.pathname.replace(/\/+$/, ""),
    realm,
    clientId,
    clientSecret,
  };
}

function parseLegacyAuthFlag(
  raw: string | undefined,
  jwksUrl: string | undefined,
  keycloak: KeycloakAdminConfig | undefined,
): boolean {
  const normalized = raw?.trim().toLowerCase();
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  if (normalized) throw Error("LEGACY_LOCAL_AUTH_ENABLED must be true or false");
  return !(jwksUrl || keycloak);
}

export function configuration(
  env: NodeJS.ProcessEnv = process.env,
): IdentityConfig {
  const port = Number(env.PORT || 8084);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Invalid PORT");
  const databaseUrl = env.DATABASE_URL || "";
  let url: URL;
  try {
    url = new URL(databaseUrl);
  } catch {
    throw Error("DATABASE_URL is required");
  }
  if (!["postgresql:", "postgres:"].includes(url.protocol))
    throw Error("DATABASE_URL must use PostgreSQL");
  const audience = env.JWT_AUDIENCE || "badminton-system";
  if (scopesFor(audience).length) throw Error("User JWT audience must differ from M2M audiences");
  const rawJwksUrl = env.IDENTITY_JWKS_URL?.trim();
  const jwksUrl = rawJwksUrl ? validateJwksUrl(rawJwksUrl) : undefined;
  const keycloak = keycloakConfiguration(env);
  const legacyLocalAuthEnabled = parseLegacyAuthFlag(
    env.LEGACY_LOCAL_AUTH_ENABLED,
    jwksUrl,
    keycloak,
  );
  return {
    port,
    databaseUrl,
    signing: signingKeys(env, !jwksUrl),
    ...(jwksUrl ? { jwksUrl } : {}),
    ...(keycloak ? { keycloak } : {}),
    legacyLocalAuthEnabled,
    issuer: env.JWT_ISSUER || "badminton-identity",
    audience,
    secureRefreshCookie: parseCookieSecure(env),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    mailpit: mailpitConfiguration(env),
    metricsToken: env.METRICS_TOKEN,
    m2mClients: loadM2mClients(env, legacyLocalAuthEnabled),
    rabbitmqUrl: env.RABBITMQ_URL,
    rabbitmqExchange: env.RABBITMQ_EXCHANGE,
    redisUrl: env.REDIS_URL?.trim() || undefined,
  };
}
