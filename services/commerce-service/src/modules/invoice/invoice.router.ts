import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/client";
import { assertCenterAccess, requireActor } from "../../common/auth";
import { badRequest, notFound } from "../../common/errors";

export function invoiceRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/invoices/:invoiceId", async (req, res) => {
    const actor = requireActor(req);
    const invoiceId = req.params.invoiceId;
    if (!z.string().uuid().safeParse(invoiceId).success) {
      throw badRequest("invoiceId không hợp lệ");
    }

    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { sale: { select: { centerId: true } } },
    });
    if (!invoice) throw notFound("Không tìm thấy hóa đơn");
    assertCenterAccess(actor, invoice.sale.centerId, [
      "staff",
      "center_manager",
      "super_admin",
    ]);

    res.json({
      id: invoice.id,
      saleId: invoice.saleId,
      invoiceNumber: invoice.invoiceNumber,
      totalAmount: invoice.totalAmount,
      currency: invoice.currency,
      createdAt: invoice.createdAt.toISOString(),
    });
  });

  return router;
}
