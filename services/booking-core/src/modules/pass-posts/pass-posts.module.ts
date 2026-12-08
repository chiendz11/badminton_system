import { Module } from "@nestjs/common";
import { InternalTokenGuard } from "../../common/auth/internal-token.guard";
import { OutboxModule } from "../../infrastructure/outbox/outbox.module";
import { InternalModule } from "../internal/internal.module";
import { InternalPassPostsController } from "./internal-pass-posts.controller";
import { PassEligibilityController } from "./pass-eligibility.controller";
import { PassExpiryWorker } from "./pass-expiry.worker";
import { PassPostsController } from "./pass-posts.controller";
import { PassPostsService } from "./pass-posts.service";

@Module({
  imports: [OutboxModule, InternalModule],
  providers: [PassPostsService, PassExpiryWorker, InternalTokenGuard],
  controllers: [
    PassPostsController,
    PassEligibilityController,
    InternalPassPostsController,
  ],
  exports: [PassPostsService, PassExpiryWorker],
})
export class PassPostsModule {}
