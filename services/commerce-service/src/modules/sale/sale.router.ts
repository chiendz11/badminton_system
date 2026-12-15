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
import { recordLowStockAlert, recordSaleCreated } from "../../common/outbox";

const CreateSaleSchema = z
  .object({
    centerId: z.string().uuid(),
    items: z
      .array(
        z
          .object({
            productId: z.string().uuid(),
            quantity: z.number().int().min(1).max(10_000),
          })
          .strict(),
      )
      .min(1)
      .max(100),
    paymentMethod: z.enum(["CASH", "EXTERNAL_REFERENCE"]),
    bookingId: z.string().uuid().optional(),
    shiftId: z.string().uuid().optional(),
    note: z.string().trim().max(500).optional(),
    courtCashAmount: z.number().int().min(0).max(1_000_000_000).optional(),
  })
  .strict();

function serializeSale(sale: {
  id: string;
  centerId: string;
  shiftId: string | null;
  bookingId: string | null;
  paymentMethod: string;
  totalAmount: number;
  courtCashAmount: number;
  currency: string;
  status: string;
  note: string | null;
  createdBy: string;
  createdAt: Date;
  invoice: { id: string; invoiceNumber: string } | null;
  items: Array<{
    productId: string;
    quantity: number;
    unitPrice: number;
    totalPrice: number;
  }>;
}) {
  return {
    id: sale.id,
    centerId: sale.centerId,
    invoiceId: sale.invoice?.id ?? sale.id,
    ...(sale.invoice?.invoiceNumber ? { invoiceNumber: sale.invoice.invoiceNumber } : {}),
    totalAmount: sale.totalAmount,
    currency: sale.currency,
    status: sale.status,
    createdAt: sale.createdAt.toISOString(),
    bookingId: sale.bookingId,
    shiftId: sale.shiftId,
    paymentMethod: sale.paymentMethod,
    courtCashAmount: sale.courtCashAmount,
    createdBy: sale.createdBy,
    note: sale.note,
    items: sale.items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      totalPrice: item.totalPrice,
    })),
  };
}

export function saleRouter(prisma: PrismaClient) {
  const router = Router();

  router.post("/sales", async (req, res) => {
    const actor = requireActor(req);
    const key = readIdempotencyKey(req);
    const body = parseWithSchema(CreateSaleSchema, req.body);

    assertCenterAccess(actor, body.centerId, ["staff", "center_manager"]);

    const outcome = await runIdempotentTransaction(
      prisma,
      {
        scope: "POST:/sales",
        actorKey: actor.userId,
        key,
        requestHash: hashPayload(body),
        statusCode: 201,
      },
      async (tx) => {
        // Aggregate duplicates and sort by productId to avoid deadlocks
        const qtyByProduct = new Map<string, number>();
        for (const item of body.items) {
          qtyByProduct.set(
            item.productId,
            (qtyByProduct.get(item.productId) ?? 0) + item.quantity,
          );
        }
        const sortedProductIds = [...qtyByProduct.keys()].sort();

        const products = await tx.product.findMany({
          where: { id: { in: sortedProductIds } },
        });
        const productById = new Map(products.map((p) => [p.id, p]));
        for (const productId of sortedProductIds) {
          const p = productById.get(productId);
          if (!p) {
            throw notFound(`Không tìm thấy sản phẩm ${productId}`);
          }
          if (!p.active) {
            throw conflict(`Sản phẩm "${p.name}" đã ngừng bán`, "PRODUCT_INACTIVE");
          }
        }

        // Resolve cash shift attachment
        let attachedShiftId: string | null = null;
        if (body.shiftId) {
          const shift = await tx.shift.findUnique({ where: { id: body.shiftId } });
          if (!shift || shift.centerId !== body.centerId) {
            throw notFound("Không tìm thấy ca trực thuộc chi nhánh này");
          }
          if (shift.status !== "OPEN") {
            throw conflict("Ca trực đã đóng, không thể gắn hóa đơn mới", "SHIFT_CLOSED");
          }
          attachedShiftId = shift.id;
        } else if (body.paymentMethod === "CASH") {
          const openShift = await tx.shift.findFirst({
            where: { centerId: body.centerId, status: "OPEN" },
          });
          attachedShiftId = openShift?.id ?? null;
        }

        const courtCashAmount = body.courtCashAmount ?? 0;
        if (courtCashAmount > 0 && (body.paymentMethod !== "CASH" || !attachedShiftId)) {
          throw badRequest(
            "Thu gộp tiền sân bằng tiền mặt vào két yêu cầu paymentMethod=CASH và đang có ca mở",
          );
        }

        // Atomic stock deduction in deterministic productId order
        const balancesAfter = new Map<string, number>();
        for (const productId of sortedProductIds) {
          const qty = qtyByProduct.get(productId)!;
          const updated = await tx.inventoryBalance.updateMany({
            where: {
              productId,
              centerId: body.centerId,
              quantity: { gte: qty },
            },
            data: { quantity: { decrement: qty } },
          });
          if (updated.count === 0) {
            const p = productById.get(productId)!;
            throw conflict(
              `Sản phẩm "${p.name}" không đủ tồn kho`,
              "INSUFFICIENT_STOCK",
            );
          }
          const bal = await tx.inventoryBalance.findUniqueOrThrow({
            where: {
              productId_centerId: {
                productId,
                centerId: body.centerId,
              },
            },
          });
          balancesAfter.set(productId, bal.quantity);
        }

        const computedItems = sortedProductIds.map((productId) => {
          const product = productById.get(productId)!;
          const quantity = qtyByProduct.get(productId)!;
          const unitPrice = product.price;
          const totalPrice = unitPrice * quantity;
          return { productId, quantity, unitPrice, totalPrice };
        });

        const totalAmount = computedItems.reduce((sum, i) => sum + i.totalPrice, 0);
        const saleId = randomUUID();
        const invoiceId = randomUUID();
        const invoiceNumber = `INV-${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${saleId.slice(0, 8).toUpperCase()}`;

        const sale = await tx.sale.create({
          data: {
            id: saleId,
            centerId: body.centerId,
            shiftId: attachedShiftId,
            bookingId: body.bookingId ?? null,
            paymentMethod: body.paymentMethod,
            totalAmount,
            courtCashAmount,
            currency: "VND",
            status: "COMPLETED",
            note: body.note ?? null,
            createdBy: actor.userId,
            items: {
              create: computedItems.map((i) => ({
                id: randomUUID(),
                productId: i.productId,
                quantity: i.quantity,
                unitPrice: i.unitPrice,
                totalPrice: i.totalPrice,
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
          include: {
            items: true,
            invoice: { select: { id: true, invoiceNumber: true } },
          },
        });

        for (const item of computedItems) {
          const product = productById.get(item.productId)!;
          const balanceAfter = balancesAfter.get(item.productId)!;
          await tx.stockMovement.create({
            data: {
              id: randomUUID(),
              productId: item.productId,
              centerId: body.centerId,
              saleId: sale.id,
              movementType: "SALE",
              quantityChange: -item.quantity,
              balanceAfter,
              note: body.bookingId
                ? `Bán POS gắn đơn sân ${body.bookingId}`
                : "Bán hàng POS tại quầy",
              createdBy: actor.userId,
            },
          });

          if (balanceAfter <= product.lowStockThreshold) {
            await recordLowStockAlert(tx, {
              productId: item.productId,
              centerId: body.centerId,
              managerId: actor.userId,
              currentStock: balanceAfter,
              threshold: product.lowStockThreshold,
              correlationId: req.requestId,
            });
          }
        }

        if (courtCashAmount > 0 && attachedShiftId) {
          await tx.cashVoucher.create({
            data: {
              id: randomUUID(),
              centerId: body.centerId,
              shiftId: attachedShiftId,
              type: "IN",
              scope: "SHIFT",
              amount: courtCashAmount,
              category: "Thu tiền sân tại quầy",
              note: body.bookingId
                ? `Thu gộp đơn sân ${body.bookingId} (${invoiceNumber})`
                : `Thu tiền sân cùng hóa đơn ${invoiceNumber}`,
              createdBy: actor.userId,
              createdByName: actor.name || actor.userId,
            },
          });
        }

        await recordSaleCreated(tx, {
          saleId: sale.id,
          centerId: body.centerId,
          totalAmount,
          correlationId: req.requestId,
        });

        return serializeSale(sale);
      },
    );

    res.status(outcome.statusCode).json(outcome.body);
  });

  router.get("/sales", async (req, res) => {
    const actor = requireActor(req);
    const centerId =
      typeof req.query.centerId === "string" ? req.query.centerId : "";
    if (!z.string().uuid().safeParse(centerId).success) {
      throw badRequest("centerId phải là UUID hợp lệ");
    }
    assertCenterAccess(actor, centerId, ["staff", "center_manager", "super_admin"]);

    const shiftId =
      typeof req.query.shiftId === "string" && req.query.shiftId
        ? req.query.shiftId
        : undefined;
    if (shiftId && !z.string().uuid().safeParse(shiftId).success) {
      throw badRequest("shiftId không hợp lệ");
    }
    const bookingId =
      typeof req.query.bookingId === "string" && req.query.bookingId
        ? req.query.bookingId
        : undefined;
    if (bookingId && !z.string().uuid().safeParse(bookingId).success) {
      throw badRequest("bookingId không hợp lệ");
    }
    const fromDate =
      typeof req.query.fromDate === "string" && req.query.fromDate
        ? req.query.fromDate
        : undefined;
    const toDate =
      typeof req.query.toDate === "string" && req.query.toDate
        ? req.query.toDate
        : undefined;
    const limitRaw = req.query.limit ? Number(req.query.limit) : 20;
    if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100) {
      throw badRequest("limit phải nằm trong khoảng 1..100");
    }
    const cursor =
      typeof req.query.cursor === "string" && req.query.cursor
        ? req.query.cursor
        : undefined;

    const rows = await prisma.sale.findMany({
      where: {
        centerId,
        ...(shiftId ? { shiftId } : {}),
        ...(bookingId ? { bookingId } : {}),
        ...(fromDate || toDate
          ? {
              createdAt: {
                ...(fromDate ? { gte: new Date(`${fromDate}T00:00:00.000Z`) } : {}),
                ...(toDate ? { lte: new Date(`${toDate}T23:59:59.999Z`) } : {}),
              },
            }
          : {}),
      },
      include: {
        items: true,
        invoice: { select: { id: true, invoiceNumber: true } },
      },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: limitRaw + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limitRaw;
    const pageRows = hasMore ? rows.slice(0, limitRaw) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    res.json({
      items: pageRows.map(serializeSale),
      nextCursor,
    });
  });

  router.get("/sales/:saleId", async (req, res) => {
    const actor = requireActor(req);
    const saleId = req.params.saleId;
    if (!z.string().uuid().safeParse(saleId).success) {
      throw badRequest("saleId không hợp lệ");
    }

    const sale = await prisma.sale.findUnique({
      where: { id: saleId },
      include: {
        items: true,
        invoice: { select: { id: true, invoiceNumber: true } },
      },
    });
    if (!sale) throw notFound("Không tìm thấy hóa đơn bán hàng");
    assertCenterAccess(actor, sale.centerId, ["staff", "center_manager", "super_admin"]);

    res.json(serializeSale(sale));
  });

  return router;
}
