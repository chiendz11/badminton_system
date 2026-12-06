import type { Actor } from "@badminton/auth-contracts";
import {
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { CenterAccessService } from "../../common/auth/center-access.service";
import { CurrentActor } from "../../common/auth/current-actor.decorator";
import { Roles } from "../../common/auth/roles.decorator";
import { RolesGuard } from "../../common/auth/roles.guard";
import { PrismaService } from "../../infrastructure/database/prisma.service";

@Controller("invoices")
@UseGuards(AuthGuard, RolesGuard)
export class InvoiceController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly centerAccess: CenterAccessService,
  ) {}

  @Get(":invoiceId")
  @Roles("center_manager", "super_admin")
  async getOne(
    @CurrentActor() actor: Actor,
    @Param("invoiceId", new ParseUUIDPipe()) invoiceId: string,
  ) {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { sale: true },
    });

    if (!invoice) {
      throw new NotFoundException({
        code: "NOT_FOUND",
        message: "Không tìm thấy hóa đơn",
      });
    }

    await this.centerAccess.assertCenterScope(actor, invoice.sale.centerId);

    return {
      id: invoice.id,
      saleId: invoice.saleId,
      invoiceNumber: invoice.invoiceNumber,
      totalAmount: invoice.totalAmount,
      currency: "VND",
      createdAt: invoice.createdAt.toISOString(),
    };
  }
}