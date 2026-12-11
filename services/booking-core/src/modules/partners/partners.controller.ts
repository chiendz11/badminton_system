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
import {
  ApprovePartnerApplicationDto,
  CreateBranchApplicationDto,
  CreatePartnerApplicationDto,
  PartnerApplicationListDto,
  RejectPartnerApplicationDto,
} from "./dto/partner-application.dto";
import { PartnersService } from "./partners.service";

const uuid = new ParseUUIDPipe({ version: "4" });

@Controller("api/v1/partner-applications")
export class PartnersController {
  constructor(
    @Inject(PartnersService) private readonly service: PartnersService,
  ) {}

  @Post()
  submit(@Body() data: CreatePartnerApplicationDto) {
    return this.service.submitApplication(data);
  }

  @Post("branch")
  @UseGuards(AuthGuard)
  submitBranch(
    @Req() req: AuthRequest,
    @Body() data: CreateBranchApplicationDto,
  ) {
    return this.service.submitBranchApplication(req.actor, data);
  }

  @Get("mine")
  @UseGuards(AuthGuard)
  listMine(@Req() req: AuthRequest) {
    return this.service.listMine(req.actor);
  }

  @Get()
  @UseGuards(AuthGuard)
  listAll(
    @Req() req: AuthRequest,
    @Query() query: PartnerApplicationListDto,
  ) {
    return this.service.listAll(req.actor, query);
  }

  @Post(":id/approve")
  @UseGuards(AuthGuard)
  approve(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: ApprovePartnerApplicationDto,
  ) {
    return this.service.approve(
      req.actor,
      id,
      data,
      req.headers.authorization,
      req.requestId,
    );
  }

  @Post(":id/reject")
  @UseGuards(AuthGuard)
  reject(
    @Req() req: AuthRequest,
    @Param("id", uuid) id: string,
    @Body() data: RejectPartnerApplicationDto,
  ) {
    return this.service.reject(req.actor, id, data);
  }
}
