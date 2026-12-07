import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import type { Request } from "express";

@Injectable()
export class MetricsGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const expected = process.env.METRICS_TOKEN;
    if (!expected) {
      throw new UnauthorizedException({
        code: "UNAUTHENTICATED",
        message: "Metrics endpoint chưa cấu hình METRICS_TOKEN",
      });
    }

    const req = context.switchToHttp().getRequest<Request>();
    const authHeader = req.headers.authorization;
    const bearer = authHeader?.startsWith("Bearer ")
      ? authHeader.slice(7).trim()
      : undefined;
    const altHeader =
      typeof req.headers["x-metrics-token"] === "string"
        ? req.headers["x-metrics-token"].trim()
        : undefined;

    if (bearer !== expected && altHeader !== expected) {
      throw new UnauthorizedException({
        code: "UNAUTHENTICATED",
        message: "Token metrics không hợp lệ",
      });
    }

    return true;
  }
}