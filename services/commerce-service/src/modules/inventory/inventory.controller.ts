import type { Actor } from "@badminton/auth-contracts";
import { Controller, Get, Query, UseGuards } from "@nestjs/common";
import { Type } from "class-transformer";
import {
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
} from "class-validator";
import { AuthGuard } from "../../common/auth/auth.guard";
import { CenterAccessService } from "../../common/auth/center-access.service";
import { CurrentActor } from "../../common/auth/current-actor.decorator";
import { Roles } from "../../common/auth/roles.decorator";
import { RolesGuard } from "../../common/auth/roles.guard";
import { PrismaService } from "../../infrastructure/database/prisma.service";

export class ListInventoryQueryDto {
  @IsUUID()
  centerId: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

@Controller("inventory")
@UseGuards(AuthGuard, RolesGuard)
export class InventoryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly centerAccess: CenterAccessService,
  ) {}

  @Get()
  @Roles("center_manager", "super_admin")
  async list(
    @CurrentActor() actor: Actor,
    @Query() query: ListInventoryQueryDto,
  ) {
    await this.centerAccess.assertCenterScope(actor, query.centerId);
    const limit = query.limit ?? 20;

    const rows = await this.prisma.inventoryBalance.findMany({
      where: { centerId: query.centerId },
      take: limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
      orderBy: [{ productId: "asc" }],
    });

    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;

    return {
      items: sliced.map((row) => ({
        productId: row.productId,
        centerId: row.centerId,
        quantity: row.quantity,
        updatedAt: row.updatedAt.toISOString(),
      })),
      nextCursor: hasMore ? sliced[sliced.length - 1].id : null,
    };
  }
}
