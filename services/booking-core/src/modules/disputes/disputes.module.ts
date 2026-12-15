import { Module } from "@nestjs/common";
import { OutboxModule } from "../../infrastructure/outbox/outbox.module";
import { DisputesController } from "./disputes.controller";
import { DisputesService } from "./disputes.service";

@Module({
  imports: [OutboxModule],
  controllers: [DisputesController],
  providers: [DisputesService],
  exports: [DisputesService],
})
export class DisputesModule {}
