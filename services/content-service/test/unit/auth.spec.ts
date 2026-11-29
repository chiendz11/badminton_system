import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { keys, signUser, signM2m, testKey } from "../../../../packages/auth-contracts/test/keys";
import { verifyActor } from "../../src/common/auth/verify-actor";

describe("verifyActor", () => {
  beforeEach(() => vi.stubEnv("IDENTITY_TEST_JWKS", JSON.stringify(keys.jwks)));
  afterEach(() => vi.unstubAllEnvs());

  it("extracts a valid signed user actor", async () => {
    const token = signUser(
      { role: "user", name: "Test User", loyaltyPoints: 100, authVersion: 1 },
      { subject: "user-123", expiresIn: 900 },
    );
    await expect(verifyActor(token)).resolves.toMatchObject({
      userId: "user-123", role: "user", name: "Test User", loyaltyPoints: 100,
    });
  });

  it("rejects a signature from a foreign key even with the expected kid", async () => {
    const token = signUser({ role: "user", authVersion: 1 },
      { subject: "user-123", expiresIn: 900 }, testKey(keys.kid));
    await expect(verifyActor(token)).rejects.toMatchObject({ status: 401 });
  });

  it.each(["badminton-identity-api", "badminton-system"])("rejects M2M JWT with audience %s", async (audience) => {
    const token = signM2m(audience, "identity:users:read", { role: "user", authVersion: 1 });
    await expect(verifyActor(token)).rejects.toMatchObject({ status: 401 });
  });

  it("rejects missing actor fields", async () => {
    const token = signUser({ authVersion: 1 }, { subject: "user-123", expiresIn: 900 });
    await expect(verifyActor(token)).rejects.toMatchObject({ status: 401 });
  });
});
