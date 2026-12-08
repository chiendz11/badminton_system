import jwt from "jsonwebtoken";
import { generateKeyPairSync, type KeyObject } from "node:crypto";

/** Local RS256 identity: tokens are verified through IDENTITY_TEST_JWKS exactly like production JWKS. */
const KID = "test-key-1";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

export function installTestIdentity() {
  const jwk = (publicKey as KeyObject).export({ format: "jwk" }) as { n: string; e: string };
  process.env.NODE_ENV = "test";
  process.env.JWT_ISSUER = "badminton-identity";
  process.env.JWT_AUDIENCE = "badminton-system";
  process.env.IDENTITY_TEST_JWKS = JSON.stringify({
    keys: [{ kty: "RSA", use: "sig", alg: "RS256", kid: KID, n: jwk.n, e: jwk.e }],
  });
}

export function userToken(
  userId: string,
  options: { expiresInSeconds?: number; issuer?: string; audience?: string; signWith?: KeyObject; name?: string } = {},
): string {
  return jwt.sign({ sub: userId, role: "user", name: options.name ?? userId, authVersion: 0 }, options.signWith ?? privateKey, {
    algorithm: "RS256",
    keyid: KID,
    issuer: options.issuer ?? "badminton-identity",
    audience: options.audience ?? "badminton-system",
    expiresIn: options.expiresInSeconds ?? 600,
  });
}

export function foreignKey(): KeyObject {
  return generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
}
