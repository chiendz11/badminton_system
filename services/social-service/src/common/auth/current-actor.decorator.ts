import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import { AppError } from "../http/app-error";
import type { AuthRequest } from "./auth.types";
import type { VerifiedActor } from "./verify-actor";

export const CurrentActor = createParamDecorator(
  (_data: unknown, context: ExecutionContext): VerifiedActor => {
    const request = context.switchToHttp().getRequest<AuthRequest>();
    if (!request.actor) throw new AppError(401, "UNAUTHENTICATED", "Không tìm thấy danh tính người dùng");
    return request.actor;
  },
);

export const RequestId = createParamDecorator(
  (_data: unknown, context: ExecutionContext): string =>
    context.switchToHttp().getRequest<AuthRequest>().requestId ?? "unknown",
);
