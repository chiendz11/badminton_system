import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { AuthRequest } from "./auth.types";
import { verifyActor } from "./verify-actor";
@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer "))
      throw new UnauthorizedException("Vui lòng đăng nhập bằng token hợp lệ");
    req.actor ??= await verifyActor(header.slice(7));
    return true;
  }
}
