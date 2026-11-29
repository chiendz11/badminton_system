import { keys } from "../../../../packages/auth-contracts/test/keys";
import { createApp as runtimeApp } from "../../src/app";
import type { GatewayConfig } from "../../src/configs/environment";
import { createUserJwtVerifier, type IdentityAccount } from "@badminton/auth-contracts";
export function fixtureAccount(userId: string): Promise<IdentityAccount> {
  const role =
    userId === "ba0d0000-0000-4000-8000-000000000001" ||
    userId.includes("admin")
      ? "super_admin"
      : userId.includes("manager") || userId === "stranger"
        ? "center_manager"
        : "user";
  return Promise.resolve({
    userId,
    role,
    isActive: true,
    isVerified: true,
    authVersion: 0,
  });
}
export function createApp(
  config: GatewayConfig,
  transport: typeof fetch = fetch,
) {
  return runtimeApp(config, transport, fixtureAccount, createUserJwtVerifier({
    issuer: config.issuer, audience: config.audience, jwks: keys.jwks,
  }));
}
