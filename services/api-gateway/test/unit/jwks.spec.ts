import jwt from "jsonwebtoken";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createUserJwtVerifier } from "@badminton/auth-contracts";
import {
  keys,
  signUser,
  testKey,
  issuer,
  audience,
  jwksUrl,
} from "../../../../packages/auth-contracts/test/keys";
import { createApp } from "../../src/app";

const next = testKey("kid-new");
const claims = { sub: "customer", role: "user", authVersion: 1 };
const issue = (key = keys) => signUser(claims, { expiresIn: 900 }, key);
const config = {
  coreUrl: "http://core",
  identityJwksUrl: jwksUrl,
  issuer,
  audience,
  metricsToken: "monitor",
  timeout: 2000,
  origins: [],
};

describe("user JWT signature policy", () => {
  it("accepts issuer keys and rejects none, HMAC and a foreign RSA key with a trusted kid", async () => {
    const transport = vi.fn<typeof fetch>(async (url) => {
      if (String(url) === jwksUrl) return Response.json(keys.jwks);
      return Response.json({ options: [] }, { status: 200 });
    });
    const app = createApp(config, transport, async (userId) => ({
      userId,
      role: "user",
      authVersion: 1,
      isActive: true,
      isVerified: true,
    }));
    const rs = issue();
    await request(app)
      .post("/api/conversations")
      .set("Authorization", "Bearer " + rs)
      .send({})
      .expect(200);
    // A public-key DER buffer is valid HMAC input to the test signer.
    const hmac = jwt.sign(
      claims,
      keys.publicKey.export({ type: "spki", format: "der" }),
      {
        algorithm: "HS256",
        keyid: keys.kid,
        issuer,
        audience,
        expiresIn: 900,
      },
    );
    const unsigned = jwt.sign(claims, "", {
      algorithm: "none",
      keyid: keys.kid,
      issuer,
      audience,
      expiresIn: 900,
    });
    const foreign = issue(testKey(keys.kid));
    for (const token of [hmac, unsigned, foreign]) {
      await request(app)
        .post("/api/conversations")
        .set("Authorization", "Bearer " + token)
        .send({})
        .expect(401);
    }
    expect(
      transport.mock.calls.filter(([url]) => url === jwksUrl),
    ).toHaveLength(1);
  });

  it("refreshes for a new kid, coalesces concurrent fetches, and retires old keys on expiry", async () => {
    let now = 10_000;
    let jwks = keys.jwks;
    const transport = vi.fn<typeof fetch>(async () => Response.json(jwks));
    const verify = createUserJwtVerifier({
      url: jwksUrl,
      issuer,
      audience,
      transport,
      clock: () => now,
    });
    const oldToken = issue();
    const newToken = issue(next);
    await verify(oldToken);
    await expect(verify(newToken)).rejects.toThrow("Unknown signing key");
    expect(transport).toHaveBeenCalledTimes(1);

    now += 10_000;
    jwks = { keys: [keys.jwk, next.jwk] };
    await Promise.all([verify(newToken), verify(newToken)]);
    await verify(oldToken);
    expect(transport).toHaveBeenCalledTimes(2);

    now += 300_000;
    jwks = next.jwks;
    await expect(verify(oldToken)).rejects.toThrow("Unknown signing key");
    await verify(newToken);
    expect(transport).toHaveBeenCalledTimes(3);
  });

  it("fails closed when an expired cache cannot be refreshed", async () => {
    let now = 0;
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(keys.jwks))
      .mockRejectedValue(new Error("unavailable"));
    const verify = createUserJwtVerifier({
      url: jwksUrl,
      issuer,
      audience,
      transport,
      clock: () => now,
    });
    await verify(issue());
    now += 300_000;
    await expect(verify(issue())).rejects.toThrow("khóa công khai");
    await expect(verify(issue())).rejects.toThrow("khóa công khai");
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("supports Keycloak certs URL, RSA-OAEP enc key filtering, aud arrays, and realm_access roles", async () => {
    const kcIssuer = "https://auth.badminton.local/realms/badminton";
    const kcUrl = `${kcIssuer}/protocol/openid-connect/certs`;
    const encJwk = { ...keys.jwk, kid: "enc-key", use: "enc", alg: "RSA-OAEP" };
    const transport = vi.fn<typeof fetch>(async (url) => {
      expect(String(url)).toBe(kcUrl);
      return Response.json({ keys: [encJwk, keys.jwk] });
    });
    const verify = createUserJwtVerifier({
      url: kcUrl,
      issuer: kcIssuer,
      audience,
      transport,
    });
    const kcToken = jwt.sign(
      {
        sub: "11111111-1111-4111-8111-111111111111",
        realm_access: { roles: ["offline_access", "center_manager"] },
        email: "partner@example.com",
        preferred_username: "partner@example.com",
      },
      keys.privateKey,
      {
        algorithm: "RS256",
        keyid: keys.kid,
        issuer: kcIssuer,
        audience: [audience, "account"],
        expiresIn: 600,
      },
    );
    await expect(verify(kcToken)).resolves.toEqual({
      userId: "11111111-1111-4111-8111-111111111111",
      role: "center_manager",
      name: "partner@example.com",
      email: "partner@example.com",
      authVersion: 0,
      loyaltyPoints: 0,
    });
  });
});
