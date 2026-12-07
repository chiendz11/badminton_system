import type { Actor } from "@badminton/auth-contracts";
import {
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { CurrentActor } from "../../common/auth/current-actor.decorator";
import { Roles } from "../../common/auth/roles.decorator";
import { RolesGuard } from "../../common/auth/roles.guard";
import { CreateStockReceiptDto } from "./stock.dto";
import { StockService } from "./stock.service";

@Controller("stock-receipts")
@UseGuards(AuthGuard, RolesGuard)
export class StockController {
  constructor(private readonly stockService: StockService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @Roles("center_manager", "super_admin")
  receive(
    @CurrentActor() actor: Actor,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() dto: CreateStockReceiptDto,
  ) {
    return this.stockService.receiveStock(actor, idempotencyKey, dto);
  }
}