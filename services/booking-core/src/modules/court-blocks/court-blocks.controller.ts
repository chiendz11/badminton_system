import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { AuthRequest } from "../../common/auth/auth.types";
import { CourtBlocksService } from "./court-blocks.service";
import { CreateCourtBlockDto, ListCourtBlocksDto } from "./dto/court-block.dto";

const uuid = new ParseUUIDPipe({ version: "4" });

@Controller("api/v1/centers/:centerId/court-blocks")
@UseGuards(AuthGuard)
export class CourtBlocksController {
  constructor(
    @Inject(CourtBlocksService) private readonly service: CourtBlocksService,
  ) {}

  @Get()
  list(
    @Req() req: AuthRequest,
    @Param("centerId", uuid) centerId: string,
    @Query() query: ListCourtBlocksDto,
  ) {
    return this.service.list(req.actor, centerId, query.date);
  }

  @Post()
  create(
    @Req() req: AuthRequest,
    @Param("centerId", uuid) centerId: string,
    @Body() data: CreateCourtBlockDto,
  ) {
    return this.service.create(req.actor, centerId, data);
  }

  @Delete(":blockId")
  cancel(
    @Req() req: AuthRequest,
    @Param("centerId", uuid) centerId: string,
    @Param("blockId", uuid) blockId: string,
  ) {
    return this.service.cancel(req.actor, centerId, blockId);
  }
}
