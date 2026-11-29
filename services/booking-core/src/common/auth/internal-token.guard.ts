import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  SetMetadata,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import {
  createM2mJwtVerifier,
  environmentVerifier,
  M2M_AUDIENCES,
  M2mAuthorizationError,
  requireM2m,
} from "@badminton/auth-contracts";
import type { Request } from "express";

const SCOPE = Symbol("service-scope");
export const RequireServiceScope = (scope: string) => SetMetadata(SCOPE, scope);
const verify = environmentVerifier(createM2mJwtVerifier, M2M_AUDIENCES.booking);

@Injectable()
export class InternalTokenGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  async canActivate(context: ExecutionContext) {
    const scope = this.reflector.get<string>(SCOPE, context.getHandler());
    if (!scope)
      throw new ForbiddenException("Service route thiếu cấu hình scope");
    try {
      await requireM2m(
        context.switchToHttp().getRequest<Request>().header("authorization"),
        verify,
        scope,
      );
      return true;
    } catch (error) {
      if (error instanceof M2mAuthorizationError) {
        if (error.status === 403) throw new ForbiddenException(error.message);
        if (error.status === 503)
          throw new ServiceUnavailableException(error.message);
        throw new UnauthorizedException(error.message);
      }
      throw error;
    }
  }
}
