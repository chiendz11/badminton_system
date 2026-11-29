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
