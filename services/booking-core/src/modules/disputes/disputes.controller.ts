import {
  Body,
  Controller,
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
import { DisputesService } from "./disputes.service";
import {
  CreateDisputeDto,
  ListDisputesDto,
  ResolveDisputeDto,
} from "./dto/dispute.dto";

const uuid = new ParseUUIDPipe({ version: "4" });

@Controller("api/v1/disputes")
@UseGuards(AuthGuard)
export class DisputesController {
  constructor(
    @Inject(DisputesService) private readonly service: DisputesService,
  ) {}

  @Get("mine")
  listMine(@Req() req: AuthRequest) {
    return this.service.listMine(req.actor);
  }

  @Post()
  submit(@Req() req: AuthRequest, @Body() data: CreateDisputeDto) {
    return this.service.submit(req.actor, data);
  }

  @Get()
  listAll(@Req() req: AuthRequest, @Query() query: ListDisputesDto) {
    return this.service.listAll(req.actor, query);
  }

  @Post(":id/resolve")
  resolve(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: ResolveDisputeDto,
  ) {
    return this.service.resolve(req.actor, id, data);
  }
}
