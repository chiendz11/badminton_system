import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  Controller,
  Get,
  Query,
  UseGuards,
} from "@nestjs/common";
import { IsUUID, Matches } from "class-validator";
import { AuthGuard } from "../../common/auth/auth.guard";
import { CenterAccessService } from "../../common/auth/center-access.service";
import { CurrentActor } from "../../common/auth/current-actor.decorator";
import { Roles } from "../../common/auth/roles.decorator";
import { RolesGuard } from "../../common/auth/roles.guard";
import { PrismaService } from "../../infrastructure/database/prisma.service";

export class SalesReportQueryDto {
  @IsUUID()
  centerId: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: "fromDate phải có định dạng YYYY-MM-DD",
  })
  fromDate: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: "toDate phải có định dạng YYYY-MM-DD",
  })
  toDate: string;
}

@Controller("reports")
@UseGuards(AuthGuard, RolesGuard)
export class ReportingController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly centerAccess: CenterAccessService,
  ) {}

  @Get("sales")
  @Roles("center_manager", "super_admin")
  async salesReport(
    @CurrentActor() actor: Actor,
    @Query() query: SalesReportQueryDto,
  ) {
    if (query.fromDate > query.toDate) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "fromDate không được lớn hơn toDate",
      });
    }

    await this.centerAccess.assertCenterScope(actor, query.centerId);

    const from = new Date(`${query.fromDate}T00:00:00.000+07:00`);
    const to = new Date(`${query.toDate}T23:59:59.999+07:00`);

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "Ngày báo cáo không hợp lệ",
      });
    }

    const aggregated = await this.prisma.sale.aggregate({
      where: {
        centerId: query.centerId,
        status: "COMPLETED",
        createdAt: { gte: from, lte: to },
      },
      _count: { id: true },
      _sum: { totalAmount: true },
    });

    return {
      centerId: query.centerId,
      fromDate: query.fromDate,
      toDate: query.toDate,
      saleCount: aggregated._count.id,
      totalAmount: aggregated._sum.totalAmount ?? 0,
      currency: "VND",
    };
  }
}