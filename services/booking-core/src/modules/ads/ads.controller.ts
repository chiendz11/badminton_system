import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { AuthRequest } from "../../common/auth/auth.types";
import { AdsService } from "./ads.service";
import {
  CreateAdCampaignDto,
  ListActiveAdsDto,
  ListAdsDto,
  UpdateAdCampaignDto,
} from "./dto/ad-campaign.dto";

const uuid = new ParseUUIDPipe({ version: "4" });

@Controller("api/v1")
export class AdsController {
  constructor(@Inject(AdsService) private readonly service: AdsService) {}

  @Get("ad-campaigns/active")
  listActive(@Query() query: ListActiveAdsDto) {
    return this.service.listActive(query);
  }

  @Get("ad-campaigns")
  @UseGuards(AuthGuard)
  listAll(@Req() req: AuthRequest, @Query() query: ListAdsDto) {
    return this.service.listAll(req.actor, query);
  }

  @Post("ad-campaigns")
  @UseGuards(AuthGuard)
  create(@Req() req: AuthRequest, @Body() data: CreateAdCampaignDto) {
    return this.service.create(req.actor, data);
  }

  @Patch("ad-campaigns/:id")
  @UseGuards(AuthGuard)
  update(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: UpdateAdCampaignDto,
  ) {
    return this.service.update(req.actor, id, data);
  }

  @Get("revenue/b2b")
  @UseGuards(AuthGuard)
  getB2bRevenue(@Req() req: AuthRequest) {
    return this.service.getB2bRevenue(req.actor);
  }
}
