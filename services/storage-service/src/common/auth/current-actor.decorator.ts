import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { AuthRequest } from "./auth.types";

export const CurrentActor = createParamDecorator((_data: unknown, ctx: ExecutionContext) => {
  const request = ctx.switchToHttp().getRequest<AuthRequest>();
  return request.actor;
});
