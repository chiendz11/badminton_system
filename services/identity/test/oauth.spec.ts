import {
  createM2mJwtVerifier,
  M2M_AUDIENCES,
  M2M_SCOPES,
} from "@badminton/auth-contracts";
import jwt from "jsonwebtoken";
import request from "supertest";
import { describe, expect, it } from "vitest";
import {
  fixtureM2mClient,
  keys,
  signUser,
} from "../../../packages/auth-contracts/test/keys";
import { createApp } from "../src/app";
import { configuration } from "../src/config/environment";
import { oauthRouter } from "../src/oauth";

const env = {
  DATABASE_URL: "postgresql://identity:test@localhost/identity",
  JWT_PRIVATE_KEY: keys.privateKey
    .export({ type: "pkcs8", format: "pem" })
    .toString(),
  JWT_KEY_ID: keys.kid,
};
const client = {
  ...fixtureM2mClient,
  clientSecret: "isolated-oauth-fixture-secret-+/=:%?~",
};
const config = configuration({
  ...env,
  M2M_CLIENTS_JSON: JSON.stringify([client]),
});
const app = () =>
  createApp(
    async () => {},
    undefined,
    false,
    undefined,
    undefined,
    config.signing.jwks,
    oauthRouter(config),
  );
const grant = {
  grant_type: "client_credentials",
  scope: M2M_SCOPES.identityUsersRead,
  audience: M2M_AUDIENCES.identity,
};
const bodyCredentials = {
  client_id: client.clientId,
  client_secret: client.clientSecret,
};

describe("OAuth client credentials", () => {
  it.each(["Basic", "form", "json"])(
    "issues an Identity-only token via %s",
    async (method) => {
      const tokenRequest = request(app()).post("/oauth/token");
      if (method === "Basic") {
        const basic = Buffer.from(
          client.clientId +
            ":" +
            new URLSearchParams({ s: client.clientSecret }).toString().slice(2),
        ).toString("base64");
        tokenRequest
          .set("Authorization", "Basic " + basic)
          .type("form")
          .send(grant);
      } else {
        tokenRequest.type(method).send({ ...grant, ...bodyCredentials });
      }
      const { body, headers } = await tokenRequest.expect(200);
      expect(headers["cache-control"]).toBe("no-store");
      expect(headers.pragma).toBe("no-cache");
      expect(body).toMatchObject({
        token_type: "Bearer",
        expires_in: 300,
        scope: grant.scope,
      });
      const token = jwt.decode(body.access_token, { complete: true })!;
      expect(token.header).toMatchObject({ alg: "RS256", kid: keys.kid });
      expect(token.payload).toMatchObject({
        iss: config.issuer,
        sub: client.clientId,
        aud: grant.audience,
        scope: grant.scope,
        token_use: "m2m",
      });
      expect(token.payload).not.toHaveProperty("role");
      expect(token.payload).not.toHaveProperty("authVersion");
      const verify = createM2mJwtVerifier({
        issuer: config.issuer,
        audience: grant.audience,
        jwks: keys.jwks,
      });
      await expect(verify(body.access_token)).resolves.toEqual({
        clientId: client.clientId,
        scopes: [grant.scope],
      });
    },
  );

  it.each([{ client_id: "unknown" }, { client_secret: "wrong-secret" }])(
    "rejects invalid credentials",
    async (override) => {
      const result = await request(app())
        .post("/oauth/token")
        .send({ ...grant, ...bodyCredentials, ...override })
        .expect(401, { error: "invalid_client" });
      expect(result.headers["cache-control"]).toBe("no-store");
    },
  );

  it.each([
    [{ scope: M2M_SCOPES.bookingCustomersRead }, "invalid_scope"],
    [{ scope: "" }, "invalid_scope"],
    [{ audience: M2M_AUDIENCES.booking }, "invalid_target"],
    [{ grant_type: "password" }, "unsupported_grant_type"],
  ])("rejects a disallowed grant request %j", async (override, error) => {
    await request(app())
      .post("/oauth/token")
      .type("form")
      .send({ ...grant, ...bodyCredentials, ...override })
      .expect(400, { error });
  });

  it("requires a client registry at production startup", () => {
    expect(() => configuration({ ...env, NODE_ENV: "production" })).toThrow(
      "M2M_CLIENTS_JSON",
    );
  });

  it("rejects a validly signed user JWT even if its audience and scope match an internal endpoint", async () => {
    const verify = createM2mJwtVerifier({
      issuer: config.issuer,
      audience: grant.audience,
      jwks: keys.jwks,
    });
    const token = signUser(
      {
        token_use: "user",
        scope: grant.scope,
        role: "super_admin",
        authVersion: 1,
      },
      { audience: grant.audience, subject: client.clientId, expiresIn: 300 },
    );
    await expect(verify(token)).rejects.toMatchObject({ status: 401 });
  });

  it("rate limits issuance by IP and prevents caching the rate-limit response", async () => {
    const server = app();
    for (let attempt = 0; attempt < 60; attempt++) {
      await request(server).post("/oauth/token").send({}).expect(400);
    }
    const result = await request(server)
      .post("/oauth/token")
      .send({})
      .expect(429);
    expect(result.headers["cache-control"]).toBe("no-store");
  });
});
