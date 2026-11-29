import { environmentJwtVerifier, JwksUnavailable } from "@badminton/auth-contracts";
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
