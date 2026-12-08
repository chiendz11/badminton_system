import { JWKS_PATH, validateJwksUrl } from "@badminton/auth-contracts";
import { paymentAttemptTtlSeconds } from "../domain/payment";

export function validateEnvironment() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  validateJwksUrl(process.env.IDENTITY_JWKS_URL || "http://localhost:8084" + JWKS_PATH);
  const ttl = Number(process.env.RESERVATION_TTL_SECONDS || 300);
  if (!Number.isInteger(ttl) || ttl < 30 || ttl > 900)
    throw new Error("Reservation TTL must be 30–900 seconds");
  paymentAttemptTtlSeconds();
  if (process.env.NODE_ENV === "production") {
    if (!process.env.METRICS_TOKEN)
      throw new Error("Production metrics require METRICS_TOKEN");
    if (process.env.METRICS_TOKEN === "local-monitoring-only")
      throw new Error("Replace the local example metrics token before production");
  }
}
