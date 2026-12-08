import { environmentJwtVerifier, JwksUnavailable, type Actor } from "@badminton/auth-contracts";
import { ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";

const verify = environmentJwtVerifier();

export async function verifyActor(token: string) {
  try {
    return await verify(token);
  } catch (error) {
    if (error instanceof JwksUnavailable) throw new ServiceUnavailableException(error.message);
    throw new UnauthorizedException("Danh tính không hợp lệ");
  }
}

export interface SocketActor extends Actor {
  /** Token expiry in epoch milliseconds; the socket is closed when it passes. */
  expiresAt: number;
}

export class SocketAuthError extends Error {
  constructor(readonly code: "UNAUTHENTICATED" | "IDENTITY_UNAVAILABLE") {
    super(code);
  }
}

/** `exp` of a token whose signature was already verified; the payload is only decoded here. */
function expiryOf(token: string): number | undefined {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8"));
    return Number.isSafeInteger(payload?.exp) ? payload.exp * 1000 : undefined;
  } catch {
    return undefined;
  }
}

export type SocketTokenVerifier = (token: string) => Promise<SocketActor>;

/** Same RS256 verifier as the HTTP guard (iss/aud/exp/claims), plus the expiry the socket must honour. */
export const verifySocketToken: SocketTokenVerifier = async (token) => {
  let actor: Actor;
  try {
    actor = await verify(token);
  } catch (error) {
    throw new SocketAuthError(error instanceof JwksUnavailable ? "IDENTITY_UNAVAILABLE" : "UNAUTHENTICATED");
  }
  const expiresAt = expiryOf(token);
  if (expiresAt === undefined || expiresAt <= Date.now()) throw new SocketAuthError("UNAUTHENTICATED");
  return { ...actor, expiresAt };
};
