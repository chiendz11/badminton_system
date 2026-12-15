import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { AuthRequest } from "../../common/auth/auth.types";
import { ListDto } from "../../common/http/list.dto";
import { CentersService } from "./centers.service";
import { UpsertCenterPaymentConfigDto } from "./dto/center-payment-config.dto";
import { CenterDto, UpdateCenterDto } from "./dto/center.dto";
const uuid = new ParseUUIDPipe({ version: "4" });
@Controller("api/v1/centers")
export class CentersController {
  constructor(
    @Inject(CentersService) private readonly service: CentersService,
  ) {}
  @Get() list(@Query() query: ListDto, @Req() req: AuthRequest) {
    return this.service.listCenters(query, req.actor);
  }
  @Get(":id") get(@Param("id", uuid) id: string) {
    return this.service.center(id);
  }
  @Post() @UseGuards(AuthGuard) create(
    @Req() req: AuthRequest,
    @Body() data: CenterDto,
  ) {
    return this.service.createCenter(req.actor, data);
  }
  @Patch(":id") @UseGuards(AuthGuard) update(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: UpdateCenterDto,
  ) {
    return this.service.updateCenter(req.actor, id, data);
  }
  @Get(":id/payment-config")
  @UseGuards(AuthGuard)
  getPaymentConfig(@Req() req: AuthRequest, @Param("id", uuid) id: string) {
    return this.service.getPaymentConfig(req.actor, id);
  }
  @Put(":id/payment-config")
  @UseGuards(AuthGuard)
  upsertPaymentConfig(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: UpsertCenterPaymentConfigDto,
  ) {
    return this.service.upsertPaymentConfig(
      req.actor,
      id,
      data,
      req.headers.authorization,
      req.requestId,
    );
  }
  @Post(":id/publish")
  @UseGuards(AuthGuard)
  publish(@Req() req: AuthRequest, @Param("id", uuid) id: string) {
    return this.service.publishCenter(req.actor, id);
  }
}
