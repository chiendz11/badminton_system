import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  randomUUID,
} from "node:crypto";
import { publicJwks } from "@badminton/auth-contracts";

export function signingKeys(env: NodeJS.ProcessEnv, requireInProd = true) {
  const input = env.JWT_PRIVATE_KEY?.trim();
  const configuredKid = env.JWT_KEY_ID?.trim();
  if (input && !configuredKid)
    throw new Error("JWT_KEY_ID is required with JWT_PRIVATE_KEY");
  if (
    requireInProd &&
    !input &&
    !["development", "test"].includes(env.NODE_ENV ?? "development")
  )
    throw new Error("JWT_PRIVATE_KEY is required outside development and test");
  if (!input && configuredKid)
    throw new Error("JWT_PRIVATE_KEY is required with JWT_KEY_ID");

  const privateKey = input
    ? createPrivateKey(
        input.startsWith("-----BEGIN")
          ? input.replace(/\\n/g, "\n")
          : Buffer.from(input, "base64").toString("utf8"),
      )
    : generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
  if (privateKey.asymmetricKeyType !== "rsa")
    throw new Error("JWT_PRIVATE_KEY must be RSA");
  const kid = configuredKid || "dev-" + randomUUID();
  const current = createPublicKey(privateKey).export({ format: "jwk" });
  const additional: unknown = env.JWT_ADDITIONAL_PUBLIC_JWKS
    ? JSON.parse(env.JWT_ADDITIONAL_PUBLIC_JWKS)
    : { keys: [] };
  const additionalKeys = (additional as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(additionalKeys))
    throw new Error("JWT_ADDITIONAL_PUBLIC_JWKS needs a keys array");
  const { jwks } = publicJwks({
    keys: [{ ...current, kid, alg: "RS256", use: "sig" }, ...additionalKeys],
  });
  return { privateKey, kid, jwks };
}
