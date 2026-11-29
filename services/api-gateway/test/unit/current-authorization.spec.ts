import type { GatewayConfig } from "../../src/configs/environment";
import { jwksUrl, keys, signUser } from "../../../../packages/auth-contracts/test/keys";
import { describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp as runtimeApp } from "../../src/app";
import { createUserJwtVerifier } from "@badminton/auth-contracts";
import {
  type IdentityAccount,
  readIdentityAccount,
  IdentityLookupError,
} from "@badminton/auth-contracts";

const userId = "ba0d0000-0000-4000-8000-000000000010";
const config = {
  coreUrl: "http://core",
  identityUrl: "http://identity",
  internalServiceToken: "internal-only-test",
  identityJwksUrl: jwksUrl,
  issuer: "badminton-identity",
  audience: "badminton-system",
  metricsToken: "monitor",
  origins: [],
  timeout: 100,
};
const createApp = (config: GatewayConfig, transport: typeof fetch) =>
  runtimeApp(config, transport, undefined, createUserJwtVerifier({
    issuer: config.issuer, audience: config.audience, jwks: keys.jwks,
  }));
const token = (payload: object = {}) =>
  signUser(
    { authVersion: 0, role: "super_admin", ...payload },
      {
      subject: userId,
      issuer: config.issuer,
      audience: config.audience,
      expiresIn: 900,
    },
  );
const active = (): IdentityAccount => ({
  userId,
  role: "super_admin",
  isActive: true,
  isVerified: true,
  authVersion: 0,
});

describe("live authorization at Gateway", () => {
  it("rechecks every request and rejects a token after lock, unlock, demotion or authorization version change", async () => {
    let account = active();
    const transport = vi.fn(async (url) =>
      String(url).includes("/internal/identity/")
        ? Response.json(account)
        : Response.json({ users: [] }),
    );
    const app = createApp(config, transport);
    const read = () =>
      request(app).get("/api/identity/users").auth(token(), { type: "bearer" });
    await read().expect(200);
    for (const patch of [
      { isActive: false },
      { authVersion: 1 },
      { role: "user" as const },
      { isVerified: false },
    ]) {
      account = { ...active(), ...patch };
      await read().expect(401);
    }
    expect(
      transport.mock.calls.filter(([url]) =>
        String(url).includes("/internal/identity/"),
      ),
    ).toHaveLength(5);
  });
  it.each([undefined, -1, "0", 0.5])(
    "rejects invalid authVersion %s before any upstream call",
    async (authVersion) => {
      const transport = vi.fn(async () => Response.json(active()));
      await request(createApp(config, transport))
        .get("/api/identity/users")
        .auth(token({ authVersion }), { type: "bearer" })
        .expect(401);
      expect(transport).not.toHaveBeenCalled();
    },
  );
  it.each([
    {},
    [],
    { ...active(), userId: "wrong" },
    { ...active(), isActive: "true" },
    { ...active(), authVersion: null },
  ])("fails closed on malformed Identity response", async (body) => {
    const app = createApp(config, async () => Response.json(body));
    await request(app)
      .get("/api/identity/users")
      .auth(token(), { type: "bearer" })
      .expect(503);
  });
  it("rejects missing service config and masks network errors without using client-supplied identity headers", async () => {
    const transport = vi.fn(async () => {
      throw Error("private-network-secret");
    });
    const response = await request(createApp(config, transport))
      .get("/api/identity/users")
      .auth(token(), { type: "bearer" })
      .set("x-internal-token", "forged")
      .expect(503);
    expect(response.text).not.toContain("private-network-secret");
    expect(transport).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        headers: {
          "x-internal-token": config.internalServiceToken,
          "Cache-Control": "no-store",
        },
        redirect: "error",
      }),
    );
    await expect(
      readIdentityAccount(userId, "http://identity", undefined, transport),
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      readIdentityAccount(
        userId,
        "http://identity",
        "secret",
        async () => new Response(null, { status: 404 }),
      ),
    ).rejects.toBeInstanceOf(IdentityLookupError);
  });
});
