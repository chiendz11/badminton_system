import { JwksUnavailable, type VerifyUserJwt } from "@badminton/auth-contracts";
import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import type { AuthRequest } from "./auth.types";

export const ACTOR_VERIFIER = Symbol("ACTOR_VERIFIER");

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    @Inject(ACTOR_VERIFIER) private readonly verifier: VerifyUserJwt,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const header = request.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new UnauthorizedException("Vui lòng đăng nhập bằng token hợp lệ");
    }
    try {
      request.actor = await this.verifier(header.slice(7));
      return true;
    } catch (error) {
      if (error instanceof JwksUnavailable) {
        throw new ServiceUnavailableException(error.message);
      }
      throw new UnauthorizedException("Danh tính không hợp lệ");
    }
  }
}
