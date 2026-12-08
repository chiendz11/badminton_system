import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { AppError } from "../http/app-error";
import type { AuthRequest } from "./auth.types";
import { verifyActor } from "./verify-actor";

@Injectable()
export class AuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? "")?.[1];
    if (!token) throw new AppError(401, "UNAUTHENTICATED", "Vui lòng đăng nhập bằng token hợp lệ");
    request.actor = await verifyActor(token);
    return true;
  }
}
