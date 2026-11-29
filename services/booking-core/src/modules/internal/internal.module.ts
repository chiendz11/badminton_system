import { APP_GUARD } from "@nestjs/core";
import { CurrentAccountGuard } from "./current-account.guard";
import { Module } from "@nestjs/common";
import { InternalTokenGuard } from "../../common/auth/internal-token.guard";
import { IdentityClientService } from "./identity-client.service";
import { InternalBookingController } from "./internal-booking.controller";

@Module({
  providers: [
    InternalTokenGuard,
    IdentityClientService,
    { provide: APP_GUARD, useClass: CurrentAccountGuard },
  ],
  controllers: [InternalBookingController],
  exports: [IdentityClientService],
})
export class InternalModule {}
