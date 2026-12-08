import { environmentJwtVerifier, JwksUnavailable, type Actor } from "@badminton/auth-contracts";
import jwt from "jsonwebtoken";
import { AppError } from "../http/app-error";

const verify = environmentJwtVerifier();

export interface VerifiedActor extends Actor {
  /** Token expiry in epoch milliseconds; sockets are closed when it passes. */
  expiresAt: number;
}

export class ActorVerificationError extends Error {
  constructor(readonly unavailable: boolean) {
    super(unavailable ? "IDENTITY_UNAVAILABLE" : "UNAUTHENTICATED");
  }
}

/** Verifies an RS256 user token (iss/aud/exp/claims) and returns the actor from claims only. */
export async function verifyAccessToken(token: string): Promise<VerifiedActor> {
  try {
    const actor = await verify(token);
    const exp = (jwt.decode(token) as { exp?: number } | null)?.exp;
    if (!Number.isSafeInteger(exp)) throw new Error("missing exp");
    return { ...actor, expiresAt: exp! * 1000 };
  } catch (error) {
    throw new ActorVerificationError(error instanceof JwksUnavailable);
  }
}

export async function verifyActor(token: string): Promise<VerifiedActor> {
  try {
    return await verifyAccessToken(token);
  } catch (error) {
    if (error instanceof ActorVerificationError && error.unavailable)
      throw new AppError(503, "IDENTITY_UNAVAILABLE", "Không thể tải khóa công khai của Identity");
    throw new AppError(401, "UNAUTHENTICATED", "Danh tính không hợp lệ");
  }
}
