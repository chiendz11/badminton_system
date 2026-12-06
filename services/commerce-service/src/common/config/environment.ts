export interface CommerceEnvironment {
  nodeEnv: string;
  port: number;
  databaseUrl: string;
  metricsToken: string;
  corsOrigins: string[];
}

export function loadEnvironment(): CommerceEnvironment {
  return {
    nodeEnv: process.env.NODE_ENV || "development",
    port: Number(process.env.PORT || 3003),
    databaseUrl: process.env.DATABASE_URL || "",
    metricsToken: process.env.METRICS_TOKEN || "",
    corsOrigins: (
      process.env.CORS_ORIGINS || "http://localhost:5173,http://localhost:5174"
    )
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

export function validateEnvironment(): CommerceEnvironment {
  const env = loadEnvironment();
  if (!Number.isInteger(env.port) || env.port <= 0 || env.port > 65535) {
    throw new Error("Invalid PORT configuration");
  }
  if (env.nodeEnv !== "test" && !env.databaseUrl) {
    throw new Error("DATABASE_URL is required");
  }
  return env;
}