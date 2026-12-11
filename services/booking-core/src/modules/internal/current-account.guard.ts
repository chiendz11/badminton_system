import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import {
  assertCurrentAccount,
  IdentityLookupError,
} from "@badminton/auth-contracts";
import { IdentityClientService } from "./identity-client.service";
import type { AuthRequest } from "../../common/auth/auth.types";
import { verifyActor } from "../../common/auth/verify-actor";

@Injectable()
export class CurrentAccountGuard implements CanActivate {
  constructor(
    @Inject(IdentityClientService)
    private readonly identity: IdentityClientService,
  ) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<AuthRequest>();
    // Health/metrics and private service credentials have their own guards.
    if (
      !req.path.toLowerCase().startsWith("/api/") ||
      !req.headers.authorization
    )
      return true;
    if (!req.headers.authorization.startsWith("Bearer "))
      throw new UnauthorizedException();
    const actor = await verifyActor(req.headers.authorization.slice(7));
    const user = await this.identity.account(actor.userId);
    try {
      assertCurrentAccount(user, actor.role, actor.authVersion);
    } catch (error) {
      if (error instanceof IdentityLookupError)
        throw new UnauthorizedException(error.message);
      throw error;
    }
    if (user.mustChangePassword) {
      throw new ForbiddenException(
        "Vui lòng đổi mật khẩu lần đầu trước khi tiếp tục",
      );
    }
    req.actor = {
      ...actor,
      centerId: user.staffCenterId ?? null,
      mustChangePassword: Boolean(user.mustChangePassword),
    };
    return true;
  }
}
