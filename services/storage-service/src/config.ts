export type StorageProviderKind = "s3" | "cloudinary" | "memory";

export interface StorageConfig {
  nodeEnv: string;
  port: number;
  mongoUri: string;
  identityJwksUrl: string;
  jwtIssuer: string;
  jwtAudience: string;
  provider: StorageProviderKind;
  s3: {
    bucket: string;
    region: string;
    endpoint?: string;
    forcePathStyle: boolean;
    publicBaseUrl?: string;
    presignTtlSeconds: number;
  };
  cloudinary: {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  };
  maxFileSizeBytes: number;
  reconcileIntervalMs: number;
  metricsToken: string;
  corsOrigins: string[];
}

export const STORAGE_CONFIG = Symbol("STORAGE_CONFIG");

function parsePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (!raw?.trim()) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} phải là số nguyên dương`);
  }
  return parsed;
}

function parseOrigins(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** Parses and validates runtime configuration for storage-service (fail-closed). */
export function loadStorageConfig(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const providerRaw = (env.STORAGE_PROVIDER || "s3").trim().toLowerCase();
  if (providerRaw !== "s3" && providerRaw !== "cloudinary" && providerRaw !== "memory") {
    throw new Error(`STORAGE_PROVIDER không hợp lệ: ${providerRaw}`);
  }
  const provider = providerRaw as StorageProviderKind;
  const bucket = (env.S3_BUCKET || "").trim();
  const region = (env.S3_REGION || env.AWS_REGION || "ap-southeast-1").trim();
  const endpoint = env.S3_ENDPOINT?.trim() || undefined;
  const publicBaseUrl = env.S3_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "") || undefined;
  const cloudName = (env.CLOUDINARY_CLOUD_NAME || "").trim();
  const apiKey = (env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = (env.CLOUDINARY_API_SECRET || "").trim();

  if (provider === "s3" && !bucket) {
    throw new Error("Thiếu S3_BUCKET khi STORAGE_PROVIDER=s3");
  }
  if (provider === "cloudinary" && (!cloudName || !apiKey || !apiSecret)) {
    throw new Error(
      "Thiếu CLOUDINARY_CLOUD_NAME / CLOUDINARY_API_KEY / CLOUDINARY_API_SECRET khi STORAGE_PROVIDER=cloudinary",
    );
  }

  return {
    nodeEnv: (env.NODE_ENV || "development").trim(),
    port: parsePositiveInt(env.PORT, 3007, "PORT"),
    mongoUri: (env.MONGODB_URI || "mongodb://127.0.0.1:27017/badminton_storage").trim(),
    identityJwksUrl: (
      env.IDENTITY_JWKS_URL || "http://127.0.0.1:8084/.well-known/jwks.json"
    ).trim(),
    jwtIssuer: (env.JWT_ISSUER || "badminton-identity").trim(),
    jwtAudience: (env.JWT_AUDIENCE || "badminton-system").trim(),
    provider,
    s3: {
      bucket,
      region,
      endpoint,
      forcePathStyle: (env.S3_FORCE_PATH_STYLE || "").trim().toLowerCase() === "true",
      publicBaseUrl,
      presignTtlSeconds: parsePositiveInt(env.S3_PRESIGN_TTL_SECONDS, 300, "S3_PRESIGN_TTL_SECONDS"),
    },
    cloudinary: {
      cloudName,
      apiKey,
      apiSecret,
    },
    maxFileSizeBytes: parsePositiveInt(
      env.MAX_FILE_SIZE_BYTES,
      10 * 1024 * 1024,
      "MAX_FILE_SIZE_BYTES",
    ),
    reconcileIntervalMs: parsePositiveInt(
      env.RECONCILE_INTERVAL_MS,
      60_000,
      "RECONCILE_INTERVAL_MS",
    ),
    metricsToken: (env.METRICS_TOKEN || "").trim(),
    corsOrigins: parseOrigins(env.CORS_ORIGINS),
  };
}
