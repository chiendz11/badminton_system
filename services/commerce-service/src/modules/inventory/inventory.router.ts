import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/client";
import { assertCenterAccess, requireActor } from "../../common/auth";
import { badRequest } from "../../common/errors";

export function inventoryRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/inventory", async (req, res) => {
    const actor = requireActor(req);
    const centerId = typeof req.query.centerId === "string" ? req.query.centerId : "";
    if (!z.string().uuid().safeParse(centerId).success) {
      throw badRequest("centerId phải là UUID hợp lệ");
    }
    assertCenterAccess(actor, centerId, ["staff", "center_manager", "super_admin"]);

    const limitRaw = req.query.limit ? Number(req.query.limit) : 20;
    if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100) {
      throw badRequest("limit phải nằm trong khoảng 1..100");
    }
    const cursor = typeof req.query.cursor === "string" && req.query.cursor ? req.query.cursor : undefined;

    const rows = await prisma.inventoryBalance.findMany({
      where: { centerId },
      include: { product: true },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: limitRaw + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limitRaw;
    const pageRows = hasMore ? rows.slice(0, limitRaw) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    res.json({
      items: pageRows.map((row) => ({
        productId: row.productId,
        centerId: row.centerId,
        quantity: row.quantity,
        updatedAt: row.updatedAt.toISOString(),
        productName: row.product.name,
        unitSell: row.product.unitSell,
        price: row.product.price,
        lowStockThreshold: row.product.lowStockThreshold,
        active: row.product.active,
        category: row.product.category,
      })),
      nextCursor,
    });
  });

  return router;
}
