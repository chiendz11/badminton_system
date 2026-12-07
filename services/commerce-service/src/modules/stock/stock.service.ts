import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { CenterAccessService } from "../../common/auth/center-access.service";
import { IdempotencyService } from "../../common/idempotency/idempotency.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import type { CreateStockReceiptDto } from "./stock.dto";

export interface StockReceiptResponse {
  receiptId: string;
  centerId: string;
  createdAt: string;
  totalCost: number;
  currency: "VND";
}

@Injectable()
export class StockService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly centerAccess: CenterAccessService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async receiveStock(
    actor: Actor,
    rawIdempotencyKey: string | undefined,
    dto: CreateStockReceiptDto,
  ): Promise<StockReceiptResponse> {
    const idempotencyKey = this.idempotency.validateKey(rawIdempotencyKey);
    await this.centerAccess.assertCenterScope(actor, dto.centerId);

    const requestHash = this.idempotency.hashPayload(dto);
    const sortedItems = [...dto.items].sort((a, b) =>
      a.productId.localeCompare(b.productId),
    );

    return this.prisma.$transaction(async (tx) => {
      const replay = await this.idempotency.findReplay<StockReceiptResponse>(
        tx,
        {
          actorId: actor.userId,
          operation: "RECEIVE_STOCK",
          idempotencyKey,
          requestHash,
        },
      );
      if (replay) return replay.body;

      const uniqueProductIds = Array.from(
        new Set(sortedItems.map((i) => i.productId)),
      );
      const products = await tx.product.findMany({
        where: { id: { in: uniqueProductIds } },
      });
      if (products.length !== uniqueProductIds.length) {
        throw new NotFoundException({
          code: "NOT_FOUND",
          message: "Một hoặc nhiều sản phẩm nhập kho không tồn tại",
        });
      }

      let totalCost = 0;
      const computedItems = sortedItems.map((item) => {
        const addedSellUnits = item.quantityImport * item.unitImportQuantity;
        const lineCost = item.quantityImport * item.importPrice;
        totalCost += lineCost;

        if (
          !Number.isSafeInteger(addedSellUnits) ||
          !Number.isSafeInteger(lineCost) ||
          !Number.isSafeInteger(totalCost)
        ) {
          throw new BadRequestException({
            code: "VALIDATION_ERROR",
            message: "Số lượng quy đổi hoặc tổng giá trị nhập vượt giới hạn an toàn",
          });
        }

        return { ...item, addedSellUnits };
      });

      const receipt = await tx.stockReceipt.create({
        data: {
          centerId: dto.centerId,
          supplier: dto.supplier?.trim() || null,
          totalCost,
          currency: "VND",
          actorId: actor.userId,
          items: {
            create: computedItems.map((item) => ({
              productId: item.productId,
              quantityImport: item.quantityImport,
              unitImportQuantity: item.unitImportQuantity,
              importPrice: item.importPrice,
              addedSellUnits: item.addedSellUnits,
            })),
          },
        },
      });

      for (const item of computedItems) {
        const balance = await tx.inventoryBalance.upsert({
          where: {
            centerId_productId: {
              centerId: dto.centerId,
              productId: item.productId,
            },
          },
          create: {
            centerId: dto.centerId,
            productId: item.productId,
            quantity: item.addedSellUnits,
          },
          update: {
            quantity: { increment: item.addedSellUnits },
          },
        });

        await tx.stockMovement.create({
          data: {
            centerId: dto.centerId,
            productId: item.productId,
            type: "IMPORT",
            delta: item.addedSellUnits,
            balanceAfter: balance.quantity,
            actorId: actor.userId,
            referenceId: receipt.id,
          },
        });
      }

      const response: StockReceiptResponse = {
        receiptId: receipt.id,
        centerId: receipt.centerId,
        createdAt: receipt.createdAt.toISOString(),
        totalCost: receipt.totalCost,
        currency: "VND",
      };

      await this.idempotency.saveResult(tx, {
        actorId: actor.userId,
        operation: "RECEIVE_STOCK",
        idempotencyKey,
        requestHash,
        responseStatus: 201,
        responseBody: response,
      });

      return response;
    });
  }
}