import { generateKeyPairSync } from "node:crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import type { PublicJwk } from "../src";

export function testKey(kid = "test-user-key") {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const { n, e } = publicKey.export({ format: "jwk" });
  const jwk: PublicJwk = {
    kty: "RSA",
    use: "sig",
    alg: "RS256",
    kid,
    n: n!,
    e: e!,
  };
  return { kid, privateKey, publicKey, jwk, jwks: { keys: [jwk] } };
}

export const keys = testKey();
export const issuer = "badminton-identity";
export const audience = "badminton-system";
export const jwksUrl = "http://identity.test/.well-known/jwks.json";

export function signUser(
  claims: object,
  options: SignOptions = {},
  key = keys,
) {
  return jwt.sign(claims, key.privateKey, {
    algorithm: "RS256",
    keyid: key.kid,
    issuer,
    audience,
    ...options,
  });
}

export function signM2m(
  audience: string, scope?: string, extra: object = {},
) {
  return signUser(
    { token_use: "m2m", ...(scope === undefined ? {} : { scope }), ...extra },
    { audience, subject: "integration-client", expiresIn: 300 },
  );
}

export const fixtureM2mClient = {
  clientId: "integration-client",
  clientSecret: "isolated-fixture-m2m-secret-with-32-chars",
  allowedAudiences: ["badminton-identity-api"],
  allowedScopes: ["identity:users:read"],
};

export const tokenUrl = "http://identity/oauth/token";
export const fixtureCredentials = {
  tokenUrl,
  clientId: fixtureM2mClient.clientId,
  clientSecret: fixtureM2mClient.clientSecret,
};
export function tokenFixtureResponse() {
  return Response.json({
    access_token: "fixture-service-jwt",
    token_type: "Bearer",
    expires_in: 300,
    scope: "identity:users:read",
  });
}
