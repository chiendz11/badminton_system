import type { Actor } from "@badminton/auth-contracts";
import { createParamDecorator, ExecutionContext } from "@nestjs/common";
import type { AuthRequest } from "./auth.types";

export const CurrentActor = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): Actor => {
    const req = ctx.switchToHttp().getRequest<AuthRequest>();
    return req.actor!;
  },
);