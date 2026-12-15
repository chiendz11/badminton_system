import { Module } from "@nestjs/common";
import { CentersModule } from "../centers/centers.module";
import { InternalSocialSessionsController } from "./internal-social-sessions.controller";
import { SocialSessionsController } from "./social-sessions.controller";
import { SocialSessionsService } from "./social-sessions.service";

@Module({
  imports: [CentersModule],
  controllers: [SocialSessionsController, InternalSocialSessionsController],
  providers: [SocialSessionsService],
  exports: [SocialSessionsService],
})
export class SocialSessionsModule {}
