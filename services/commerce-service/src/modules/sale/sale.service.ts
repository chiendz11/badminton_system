import { randomUUID } from "node:crypto";
import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import type { Prisma } from "../../../generated/client";
import { CenterAccessService } from "../../common/auth/center-access.service";
import { IdempotencyService } from "../../common/idempotency/idempotency.service";
import { Telemetry } from "../../common/observability/telemetry";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import type { CreateSaleDto } from "./sale.dto";

export interface SaleResponse {
  id: string;
  centerId: string;
  invoiceId: string;
  totalAmount: number;
  currency: "VND";
  status: "COMPLETED";
  createdAt: string;
  items: Array<{
    productId: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
  }>;
}

@Injectable()
export class SaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly centerAccess: CenterAccessService,
    private readonly idempotency: IdempotencyService,
    private readonly telemetry: Telemetry,
  ) {}

  async createSale(
    actor: Actor,
    rawIdempotencyKey: string | undefined,
    requestId: string | undefined,
    dto: CreateSaleDto,
  ): Promise<SaleResponse> {
    const idempotencyKey = this.idempotency.validateKey(rawIdempotencyKey);
    await this.centerAccess.assertCenterScope(actor, dto.centerId);

    const requestHash = this.idempotency.hashPayload(dto);

    const aggregatedMap = new Map<string, number>();
    for (const item of dto.items) {
      aggregatedMap.set(
        item.productId,
        (aggregatedMap.get(item.productId) ?? 0) + item.quantity,
      );
    }
    const orderedItems = Array.from(aggregatedMap.entries())
      .map(([productId, quantity]) => ({ productId, quantity }))
      .sort((a, b) => a.productId.localeCompare(b.productId));

    const endTimer = this.telemetry.metrics.transactions.startTimer({
      operation: "create_sale",
    });

    try {
      return await this.prisma.$transaction(async (tx) => {
        const replay = await this.idempotency.findReplay<SaleResponse>(tx, {
          actorId: actor.userId,
          operation: "CREATE_SALE",
          idempotencyKey,
          requestHash,
        });
        if (replay) return replay.body;

        const productIds = orderedItems.map((i) => i.productId);
        const products = await tx.product.findMany({
          where: { id: { in: productIds } },
        });
        const productMap = new Map(products.map((p) => [p.id, p]));

        for (const item of orderedItems) {
          const product = productMap.get(item.productId);
          if (!product) {
            throw new NotFoundException({
              code: "NOT_FOUND",
              message: `Không tìm thấy sản phẩm ${item.productId}`,
            });
          }
          if (!product.active) {
            throw new BadRequestException({
              code: "VALIDATION_ERROR",
              message: `Sản phẩm ${product.name} đã ngừng kinh doanh`,
            });
          }
        }

        const saleId = randomUUID();
        const invoiceId = randomUUID();
        const invoiceNumber = `INV-${Date.now()}-${saleId.slice(0, 8).toUpperCase()}`;

        let totalAmount = 0;
        const resolvedLines: Array<{
          productId: string;
          quantity: number;
          unitPrice: number;
          totalPrice: number;
          balanceAfter: number;
        }> = [];

        for (const item of orderedItems) {
          const product = productMap.get(item.productId)!;

          const updated = await tx.inventoryBalance.updateMany({
            where: {
              centerId: dto.centerId,
              productId: item.productId,
              quantity: { gte: item.quantity },
            },
            data: { quantity: { decrement: item.quantity } },
          });

          if (updated.count === 0) {
            this.telemetry.metrics.conflicts.inc({ operation: "create_sale" });
            throw new ConflictException({
              code: "INSUFFICIENT_STOCK",
              message: `Sản phẩm "${product.name}" không đủ tồn kho`,
            });
          }

          const balance = await tx.inventoryBalance.findUniqueOrThrow({
            where: {
              centerId_productId: {
                centerId: dto.centerId,
                productId: item.productId,
              },
            },
          });

          const totalPrice = product.price * item.quantity;
          totalAmount += totalPrice;

          if (
            !Number.isSafeInteger(totalPrice) ||
            !Number.isSafeInteger(totalAmount)
          ) {
            throw new BadRequestException({
              code: "VALIDATION_ERROR",
              message: "Tổng tiền hóa đơn vượt giới hạn số nguyên an toàn",
            });
          }

          resolvedLines.push({
            productId: item.productId,
            quantity: item.quantity,
            unitPrice: product.price,
            totalPrice,
            balanceAfter: balance.quantity,
          });
        }

        const createdSale = await tx.sale.create({
          data: {
            id: saleId,
            centerId: dto.centerId,
            cashierUserId: actor.userId,
            totalAmount,
            currency: "VND",
            paymentMethod: dto.paymentMethod,
            status: "COMPLETED",
            items: {
              create: resolvedLines.map((line) => ({
                productId: line.productId,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                totalPrice: line.totalPrice,
              })),
            },
            invoice: {
              create: {
                id: invoiceId,
                invoiceNumber,
                totalAmount,
                currency: "VND",
              },
            },
          },
        });

        for (const line of resolvedLines) {
          await tx.stockMovement.create({
            data: {
              centerId: dto.centerId,
              productId: line.productId,
              type: "SALE",
              delta: -line.quantity,
              balanceAfter: line.balanceAfter,
              actorId: actor.userId,
              referenceId: saleId,
            },
          });
        }

        const resultBody: SaleResponse = {
          id: createdSale.id,
          centerId: createdSale.centerId,
          invoiceId,
          totalAmount: createdSale.totalAmount,
          currency: "VND",
          status: "COMPLETED",
          createdAt: createdSale.createdAt.toISOString(),
          items: resolvedLines.map((line) => ({
            productId: line.productId,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            totalPrice: line.totalPrice,
          })),
        };

        await tx.outboxEvent.create({
          data: {
            type: "commerce.sale-created.v1",
            aggregateId: saleId,
            correlationId: requestId || null,
            payload: JSON.parse(
              JSON.stringify({
                saleId,
                invoiceId,
                invoiceNumber,
                centerId: dto.centerId,
                cashierUserId: actor.userId,
                totalAmount,
                currency: "VND",
                items: resultBody.items,
              }),
            ) as Prisma.InputJsonValue,
          },
        });

        await this.idempotency.saveResult(tx, {
          actorId: actor.userId,
          operation: "CREATE_SALE",
          idempotencyKey,
          requestHash,
          responseStatus: 201,
          responseBody: resultBody,
        });

        this.telemetry.metrics.transitions.inc({ action: "sale_completed" });
        return resultBody;
      });
    } finally {
      endTimer();
    }
  }

  async getSale(actor: Actor, saleId: string): Promise<SaleResponse> {
    const sale = await this.prisma.sale.findUnique({
      where: { id: saleId },
      include: { items: true, invoice: true },
    });

    if (!sale || !sale.invoice) {
      throw new NotFoundException({
        code: "NOT_FOUND",
        message: "Không tìm thấy giao dịch bán hàng",
      });
    }

    await this.centerAccess.assertCenterScope(actor, sale.centerId);

    return {
      id: sale.id,
      centerId: sale.centerId,
      invoiceId: sale.invoice.id,
      totalAmount: sale.totalAmount,
      currency: "VND",
      status: "COMPLETED",
      createdAt: sale.createdAt.toISOString(),
      items: sale.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        totalPrice: item.totalPrice,
      })),
    };
  }
}