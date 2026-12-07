import type { Actor } from "@badminton/auth-contracts";
import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import type { AuthRequest } from "../../common/auth/auth.types";
import { CurrentActor } from "../../common/auth/current-actor.decorator";
import { Roles } from "../../common/auth/roles.decorator";
import { RolesGuard } from "../../common/auth/roles.guard";
import {
  CreatePartnerContractDto,
  ListPartnerContractsQueryDto,
  UpdatePartnerContractStatusDto,
} from "./contract.dto";
import { ContractService } from "./contract.service";

@Controller("partner-contracts")
@UseGuards(AuthGuard, RolesGuard)
export class ContractController {
  constructor(private readonly contractService: ContractService) {}

  @Get()
  @Roles("center_manager", "super_admin")
  list(
    @CurrentActor() actor: Actor,
    @Query() query: ListPartnerContractsQueryDto,
  ) {
    return this.contractService.list(actor, query);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Roles("super_admin")
  create(
    @CurrentActor() actor: Actor,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Req() req: AuthRequest,
    @Body() dto: CreatePartnerContractDto,
  ) {
    return this.contractService.create(
      actor,
      idempotencyKey,
      req.requestId,
      dto,
    );
  }

  @Get(":contractId")
  @Roles("center_manager", "super_admin")
  getOne(
    @CurrentActor() actor: Actor,
    @Param("contractId", new ParseUUIDPipe()) contractId: string,
  ) {
    return this.contractService.getOne(actor, contractId);
  }

  @Patch(":contractId/status")
  @Roles("super_admin")
  updateStatus(
    @CurrentActor() actor: Actor,
    @Param("contractId", new ParseUUIDPipe()) contractId: string,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Req() req: AuthRequest,
    @Body() dto: UpdatePartnerContractStatusDto,
  ) {
    return this.contractService.updateStatus(
      actor,
      contractId,
      idempotencyKey,
      req.requestId,
      dto,
    );
  }
}