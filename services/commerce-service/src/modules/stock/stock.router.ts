import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/client";
import { assertCenterAccess, requireActor } from "../../common/auth";
import { badRequest, conflict, notFound, parseWithSchema } from "../../common/errors";
import {
  hashPayload,
  readIdempotencyKey,
  runIdempotentTransaction,
} from "../../common/idempotency";

const StockReceiptSchema = z
  .object({
    centerId: z.string().uuid(),
    supplier: z.string().trim().max(200).optional(),
    items: z
      .array(
        z
          .object({
            productId: z.string().uuid(),
            quantityImport: z.number().int().min(1).max(100_000),
            unitImportQuantity: z.number().int().min(1).max(100_000),
            importPrice: z.number().int().min(0).max(1_000_000_000),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict();

const StockAdjustmentSchema = z
  .object({
    centerId: z.string().uuid(),
    productId: z.string().uuid(),
    deltaQuantity: z
      .number()
      .int()
      .min(-100_000)
      .max(100_000)
      .refine((v) => v !== 0, "deltaQuantity phải khác 0"),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export function stockRouter(prisma: PrismaClient) {
  const router = Router();

  router.post("/stock-receipts", async (req, res) => {
    const actor = requireActor(req);
    const key = readIdempotencyKey(req);
    const body = parseWithSchema(StockReceiptSchema, req.body);

    assertCenterAccess(actor, body.centerId, ["center_manager", "super_admin"]);

    const outcome = await runIdempotentTransaction(
      prisma,
      {
        scope: "POST:/stock-receipts",
        actorKey: actor.userId,
        key,
        requestHash: hashPayload(body),
        statusCode: 201,
      },
      async (tx) => {
        const productIds = [...new Set(body.items.map((i) => i.productId))].sort();
        const products = await tx.product.findMany({
          where: { id: { in: productIds } },
        });
        if (products.length !== productIds.length) {
          throw notFound("Một hoặc nhiều sản phẩm trong phiếu nhập không tồn tại");
        }

        const totalCost = body.items.reduce(
          (sum, item) => sum + item.quantityImport * item.importPrice,
          0,
        );
        if (!Number.isSafeInteger(totalCost) || totalCost > 1_500_000_000) {
          throw badRequest("Tổng chi phí nhập kho vượt ngưỡng hợp lệ");
        }

        const receipt = await tx.stockReceipt.create({
          data: {
            id: randomUUID(),
            centerId: body.centerId,
            supplier: body.supplier || null,
            totalCost,
            currency: "VND",
            createdBy: actor.userId,
          },
        });

        // Sort items by productId for deterministic row-lock ordering
        const sortedItems = [...body.items].sort((a, b) =>
          a.productId.localeCompare(b.productId),
        );

        for (const item of sortedItems) {
          const addedUnits = item.quantityImport * item.unitImportQuantity;
          const balance = await tx.inventoryBalance.upsert({
            where: {
              productId_centerId: {
                productId: item.productId,
                centerId: body.centerId,
              },
            },
            create: {
              id: randomUUID(),
              productId: item.productId,
              centerId: body.centerId,
              quantity: addedUnits,
            },
            update: {
              quantity: { increment: addedUnits },
            },
          });

          await tx.stockMovement.create({
            data: {
              id: randomUUID(),
              productId: item.productId,
              centerId: body.centerId,
              receiptId: receipt.id,
              movementType: "RECEIPT",
              quantityChange: addedUnits,
              balanceAfter: balance.quantity,
              note: body.supplier
                ? `Nhập kho từ ${body.supplier}`
                : "Nhập kho",
              createdBy: actor.userId,
            },
          });
        }

        return {
          receiptId: receipt.id,
          centerId: receipt.centerId,
          createdAt: receipt.createdAt.toISOString(),
          totalCost: receipt.totalCost,
          currency: receipt.currency,
        };
      },
    );

    res.status(outcome.statusCode).json(outcome.body);
  });

  router.post("/stock-adjustments", async (req, res) => {
    const actor = requireActor(req);
    const key = readIdempotencyKey(req);
    const body = parseWithSchema(StockAdjustmentSchema, req.body);

    assertCenterAccess(actor, body.centerId, ["center_manager", "super_admin"]);

    const outcome = await runIdempotentTransaction(
      prisma,
      {
        scope: "POST:/stock-adjustments",
        actorKey: actor.userId,
        key,
        requestHash: hashPayload(body),
        statusCode: 201,
      },
      async (tx) => {
        const product = await tx.product.findUnique({
          where: { id: body.productId },
        });
        if (!product) throw notFound("Không tìm thấy sản phẩm");

        let balanceAfter: number;
        if (body.deltaQuantity < 0) {
          const decrementBy = Math.abs(body.deltaQuantity);
          const updated = await tx.inventoryBalance.updateMany({
            where: {
              productId: body.productId,
              centerId: body.centerId,
              quantity: { gte: decrementBy },
            },
            data: { quantity: { decrement: decrementBy } },
          });
          if (updated.count === 0) {
            throw conflict(
              "Tồn kho không đủ để điều chỉnh giảm",
              "INSUFFICIENT_STOCK",
            );
          }
          const current = await tx.inventoryBalance.findUniqueOrThrow({
            where: {
              productId_centerId: {
                productId: body.productId,
                centerId: body.centerId,
              },
            },
          });
          balanceAfter = current.quantity;
        } else {
          const upserted = await tx.inventoryBalance.upsert({
            where: {
              productId_centerId: {
                productId: body.productId,
                centerId: body.centerId,
              },
            },
            create: {
              id: randomUUID(),
              productId: body.productId,
              centerId: body.centerId,
              quantity: body.deltaQuantity,
            },
            update: {
              quantity: { increment: body.deltaQuantity },
            },
          });
          balanceAfter = upserted.quantity;
        }

        const movement = await tx.stockMovement.create({
          data: {
            id: randomUUID(),
            productId: body.productId,
            centerId: body.centerId,
            movementType: "ADJUSTMENT",
            quantityChange: body.deltaQuantity,
            balanceAfter,
            note: body.reason,
            createdBy: actor.userId,
          },
        });

        return {
          id: movement.id,
          productId: movement.productId,
          productName: product.name,
          centerId: movement.centerId,
          receiptId: movement.receiptId,
          saleId: movement.saleId,
          movementType: movement.movementType,
          quantityChange: movement.quantityChange,
          balanceAfter: movement.balanceAfter,
          note: movement.note,
          createdBy: movement.createdBy,
          createdAt: movement.createdAt.toISOString(),
        };
      },
    );

    res.status(outcome.statusCode).json(outcome.body);
  });

  router.get("/stock-movements", async (req, res) => {
    const actor = requireActor(req);
    const centerId =
      typeof req.query.centerId === "string" ? req.query.centerId : "";
    if (!z.string().uuid().safeParse(centerId).success) {
      throw badRequest("centerId phải là UUID hợp lệ");
    }
    assertCenterAccess(actor, centerId, ["staff", "center_manager", "super_admin"]);

    const limitRaw = req.query.limit ? Number(req.query.limit) : 20;
    if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100) {
      throw badRequest("limit phải nằm trong khoảng 1..100");
    }
    const cursor =
      typeof req.query.cursor === "string" && req.query.cursor
        ? req.query.cursor
        : undefined;

    const rows = await prisma.stockMovement.findMany({
      where: { centerId },
      include: { product: { select: { name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: limitRaw + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limitRaw;
    const pageRows = hasMore ? rows.slice(0, limitRaw) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    res.json({
      items: pageRows.map((m) => ({
        id: m.id,
        productId: m.productId,
        productName: m.product.name,
        centerId: m.centerId,
        receiptId: m.receiptId,
        saleId: m.saleId,
        movementType: m.movementType,
        quantityChange: m.quantityChange,
        balanceAfter: m.balanceAfter,
        note: m.note,
        createdBy: m.createdBy,
        createdAt: m.createdAt.toISOString(),
      })),
      nextCursor,
    });
  });

  return router;
}
