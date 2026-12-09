import { configuredM2m, type M2mCredentials } from "@badminton/auth-contracts";

export interface NotificationConfig {
  port: number;
  mongoUri: string;
  rabbit: {
    url: string;
    exchange: string;
    queue: string;
    deadLetterExchange: string;
    deadLetterQueue: string;
    prefetch: number;
    maxAttempts: number;
    retryBaseMs: number;
    consumerEnabled: boolean;
  };
  bookingCore?: { origin: string; credentials: M2mCredentials };
  /** Identity internal recipient lookups (contact + user directory); unset = local fallbacks. */
  identity?: { origin: string; credentials: M2mCredentials; cacheTtlMs: number };
  superAdminUserIds: string[];
  smtp?: { host: string; port: number; from: string };
  email: { intervalMs: number; maxAttempts: number };
  metricsToken?: string;
  corsOrigins: string[];
  /** Browser origins allowed to open the /notifications Socket.IO namespace (exact match). */
  socketAllowedOrigins: string[];
  /** Optional Redis/Valkey URL for multi-replica Socket.IO broadcast adapter. */
  redisUrl?: string;
  socketIoRedisAdapterEnabled: boolean;
}

export const NOTIFICATION_CONFIG = Symbol("NOTIFICATION_CONFIG");

function positiveInt(value: string | undefined, fallback: number, name: string) {
  if (value === undefined || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1)
    throw new Error(`${name} must be a positive integer`);
  return parsed;
}

function origin(value: string, name: string) {
  const url = new URL(value);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  )
    throw new Error(`${name} must be an HTTP(S) origin without path or credentials`);
  return url.origin;
}

/** Exact browser origin; "*" and malformed values fail startup instead of opening the socket to anyone. */
function socketOrigin(value: string) {
  try {
    const parsed = origin(value, "SOCKET_ALLOWED_ORIGINS");
    if (parsed !== value) throw new Error();
    return parsed;
  } catch {
    throw new Error(`SOCKET_ALLOWED_ORIGINS contains an invalid origin: ${value}`);
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): NotificationConfig {
  const credentials = configuredM2m(env);
  const bookingOrigin = env.BOOKING_CORE_INTERNAL_URL;
  const identityOrigin = env.IDENTITY_INTERNAL_URL?.trim();
  if (credentials && !bookingOrigin && !identityOrigin)
    throw new Error(
      "BOOKING_CORE_INTERNAL_URL or IDENTITY_INTERNAL_URL is required when M2M credentials are set",
    );
  const smtpHost = env.SMTP_HOST?.trim();
  return {
    port: positiveInt(env.PORT, 3006, "PORT"),
    mongoUri: env.MONGODB_URI || "mongodb://127.0.0.1:27017/badminton_notification",
    rabbit: {
      url: env.RABBITMQ_URL || "amqp://guest:guest@127.0.0.1:5672",
      exchange: env.RABBITMQ_EXCHANGE || "badminton.events",
      queue: env.RABBITMQ_QUEUE || "notification-service.events",
      deadLetterExchange: env.RABBITMQ_DLX || "notification.dlx",
      deadLetterQueue: env.RABBITMQ_DLQ || "notification.dlq",
      prefetch: positiveInt(env.RABBITMQ_PREFETCH, 10, "RABBITMQ_PREFETCH"),
      maxAttempts: positiveInt(env.CONSUMER_MAX_ATTEMPTS, 5, "CONSUMER_MAX_ATTEMPTS"),
      retryBaseMs: positiveInt(env.CONSUMER_RETRY_BASE_MS, 500, "CONSUMER_RETRY_BASE_MS"),
      consumerEnabled: env.RABBITMQ_CONSUMER_ENABLED !== "false",
    },
    bookingCore:
      credentials && bookingOrigin
        ? { origin: origin(bookingOrigin, "BOOKING_CORE_INTERNAL_URL"), credentials }
        : undefined,
    identity:
      credentials && identityOrigin
        ? {
            origin: origin(identityOrigin, "IDENTITY_INTERNAL_URL"),
            credentials,
            cacheTtlMs: positiveInt(env.IDENTITY_CACHE_TTL_SECONDS, 60, "IDENTITY_CACHE_TTL_SECONDS") * 1000,
          }
        : undefined,
    superAdminUserIds: (env.SUPER_ADMIN_USER_IDS || "")
      .split(",")
      .map((id) => id.trim())
      .filter((id) => id.length > 0 && id.length <= 128),
    smtp: smtpHost
      ? {
          host: smtpHost,
          port: positiveInt(env.SMTP_PORT, 1025, "SMTP_PORT"),
          from: env.MAIL_FROM || "Badminton System <noreply@badminton.local>",
        }
      : undefined,
    email: {
      intervalMs: positiveInt(env.EMAIL_DISPATCH_INTERVAL_MS, 5000, "EMAIL_DISPATCH_INTERVAL_MS"),
      maxAttempts: positiveInt(env.EMAIL_MAX_ATTEMPTS, 5, "EMAIL_MAX_ATTEMPTS"),
    },
    metricsToken: env.METRICS_TOKEN || undefined,
    corsOrigins: (env.CORS_ORIGINS || "http://localhost:5173,http://localhost:5174")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    socketAllowedOrigins: (env.SOCKET_ALLOWED_ORIGINS || "http://localhost:5173")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map(socketOrigin),
    redisUrl: env.REDIS_URL?.trim() || undefined,
    socketIoRedisAdapterEnabled: env.SOCKET_IO_REDIS_ADAPTER_ENABLED !== "false",
  };
}
