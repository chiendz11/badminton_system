import { Module } from "@nestjs/common";
import { CentersModule } from "../centers/centers.module";
import { CourtBlocksController } from "./court-blocks.controller";
import { CourtBlocksService } from "./court-blocks.service";

@Module({
  imports: [CentersModule],
  providers: [CourtBlocksService],
  controllers: [CourtBlocksController],
  exports: [CourtBlocksService],
})
export class CourtBlocksModule {}
