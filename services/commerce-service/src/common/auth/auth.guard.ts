import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { AuthRequest } from "./auth.types";
import { verifyActor } from "./verify-actor";

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      throw new UnauthorizedException({
        code: "UNAUTHENTICATED",
        message: "Vui lòng đăng nhập bằng token hợp lệ",
      });
    }
    const token = header.slice(7).trim();
    if (!token) {
      throw new UnauthorizedException({
        code: "UNAUTHENTICATED",
        message: "Token trống",
      });
    }
    req.actor ??= await verifyActor(token);
    return true;
  }
}