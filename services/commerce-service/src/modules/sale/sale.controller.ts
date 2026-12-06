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
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import type { AuthRequest } from "../../common/auth/auth.types";
import { CurrentActor } from "../../common/auth/current-actor.decorator";
import { Roles } from "../../common/auth/roles.decorator";
import { RolesGuard } from "../../common/auth/roles.guard";
import { CreateSaleDto } from "./sale.dto";
import { SaleService } from "./sale.service";

@Controller("sales")
@UseGuards(AuthGuard, RolesGuard)
export class SaleController {
  constructor(private readonly saleService: SaleService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Roles("center_manager", "super_admin")
  create(
    @CurrentActor() actor: Actor,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Req() req: AuthRequest,
    @Body() dto: CreateSaleDto,
  ) {
    return this.saleService.createSale(
      actor,
      idempotencyKey,
      req.requestId,
      dto,
    );
  }

  @Get(":saleId")
  @Roles("center_manager", "super_admin")
  getOne(
    @CurrentActor() actor: Actor,
    @Param("saleId", new ParseUUIDPipe()) saleId: string,
  ) {
    return this.saleService.getSale(actor, saleId);
  }
}