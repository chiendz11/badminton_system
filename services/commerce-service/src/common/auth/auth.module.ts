import { Global, Module } from "@nestjs/common";
import { AuthGuard } from "./auth.guard";
import { CenterAccessService } from "./center-access.service";
import { RolesGuard } from "./roles.guard";

@Global()
@Module({
  providers: [AuthGuard, RolesGuard, CenterAccessService],
  exports: [AuthGuard, RolesGuard, CenterAccessService],
})
export class AuthModule {}