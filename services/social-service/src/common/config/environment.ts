import { configuredM2m } from "@badminton/auth-contracts";

export const SERVICE_NAME = "social-service";

export function socketAllowedOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set(
    (env.SOCKET_ALLOWED_ORIGINS || "http://localhost:5173")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

export function corsOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  return new Set(
    (env.CORS_ORIGINS || env.SOCKET_ALLOWED_ORIGINS || "http://localhost:5173")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
}

export function positiveInt(value: string | undefined, fallback: number, min = 1): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min ? parsed : fallback;
}

/** Six hours: see docs/services/social-service.md, "Đồng bộ danh bạ từ Identity". */
export const DEFAULT_DIRECTORY_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
export const MIN_DIRECTORY_SYNC_INTERVAL_MS = 60_000;

/**
 * Period of the background full directory sync: 0 turns it off, unset uses the default.
 * Returns undefined for an invalid value (validateEnvironment rejects it).
 */
export function directorySyncIntervalMs(env: NodeJS.ProcessEnv = process.env): number | undefined {
  const raw = env.DIRECTORY_SYNC_INTERVAL_MS;
  if (raw === undefined || raw === "") return DEFAULT_DIRECTORY_SYNC_INTERVAL_MS;
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) return undefined;
  if (value === 0) return 0;
  // setInterval silently turns delays above 2^31-1 ms (~24.8 days) into 1 ms.
  return value >= MIN_DIRECTORY_SYNC_INTERVAL_MS && value <= 2_147_483_647 ? value : undefined;
}

/** Fails fast on configuration that would otherwise turn into an open or silently broken service. */
export function validateEnvironment(env: NodeJS.ProcessEnv = process.env) {
  const errors: string[] = [];
  if (!env.MONGODB_URI) errors.push("MONGODB_URI is required");
  for (const origin of socketAllowedOrigins(env)) {
    if (origin === "*") errors.push("SOCKET_ALLOWED_ORIGINS must not contain *");
    else {
      try {
        const url = new URL(origin);
        if (url.origin !== origin) errors.push(`Invalid origin ${origin}`);
      } catch {
        errors.push(`Invalid origin ${origin}`);
      }
    }
  }
  for (const name of ["BOOKING_CORE_INTERNAL_URL", "IDENTITY_INTERNAL_URL", "MEILI_URL"]) {
    const value = env[name];
    if (!value) continue;
    try {
      const url = new URL(value);
      if (!["http:", "https:"].includes(url.protocol) || url.username || url.password)
        errors.push(`${name} must be an HTTP(S) URL without credentials`);
    } catch {
      errors.push(`${name} must be a URL`);
    }
  }
  if (
    env.DIRECTORY_SYNC_INTERVAL_MS !== undefined &&
    env.DIRECTORY_SYNC_INTERVAL_MS !== "" &&
    directorySyncIntervalMs(env) === undefined
  )
    errors.push(`DIRECTORY_SYNC_INTERVAL_MS must be 0 (off) or an integer from ${MIN_DIRECTORY_SYNC_INTERVAL_MS} to 2147483647`);
  if (env.MEILI_USERS_INDEX && !/^[A-Za-z0-9_-]{1,64}$/.test(env.MEILI_USERS_INDEX))
    errors.push("MEILI_USERS_INDEX must match [A-Za-z0-9_-]{1,64}");
  try {
    configuredM2m(env);
  } catch (error) {
    errors.push((error as Error).message);
  }
  if (env.NODE_ENV === "production") {
    if (!env.METRICS_TOKEN || env.METRICS_TOKEN.length < 16)
      errors.push("METRICS_TOKEN (>=16 chars) is required in production");
    if (!env.BOOKING_CORE_INTERNAL_URL) errors.push("BOOKING_CORE_INTERNAL_URL is required in production");
    if (!env.IDENTITY_TOKEN_URL) errors.push("M2M credentials are required in production");
    if (!env.RABBITMQ_URL) errors.push("RABBITMQ_URL is required in production");
    if (!env.MEILI_URL) errors.push("MEILI_URL is required in production");
    if (!env.IDENTITY_INTERNAL_URL) errors.push("IDENTITY_INTERNAL_URL is required in production");
    if (!env.MEILI_MASTER_KEY || env.MEILI_MASTER_KEY.length < 16)
      errors.push("MEILI_MASTER_KEY (>=16 chars) is required in production");
  }
  if (errors.length) throw new Error("Invalid social-service environment: " + errors.join("; "));
}
