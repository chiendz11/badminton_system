import {
  environmentJwtVerifier,
  JwksUnavailable,
  type Actor,
  type VerifyUserJwt,
} from "@badminton/auth-contracts";
import {
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";

let cachedVerifier: VerifyUserJwt | null = null;

function getVerifier(): VerifyUserJwt {
  cachedVerifier ??= environmentJwtVerifier();
  return cachedVerifier;
}

export async function verifyActor(token: string): Promise<Actor> {
  try {
    return await getVerifier()(token);
  } catch (error) {
    if (error instanceof JwksUnavailable) {
      throw new ServiceUnavailableException({
        code: "DEPENDENCY_UNAVAILABLE",
        message: error.message,
      });
    }
    throw new UnauthorizedException({
      code: "UNAUTHENTICATED",
      message: "Danh tính không hợp lệ",
    });
  }
}