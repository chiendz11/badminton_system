import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/client";
import {
  assertCenterAccess,
  requireActor,
  resolveAuthorizedCenters,
} from "../../common/auth";
import { badRequest } from "../../common/errors";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function reportingRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/reports/sales", async (req, res) => {
    const actor = requireActor(req);
    const centerId =
      typeof req.query.centerId === "string" ? req.query.centerId : "";
    const fromDate =
      typeof req.query.fromDate === "string" ? req.query.fromDate : "";
    const toDate =
      typeof req.query.toDate === "string" ? req.query.toDate : "";

    if (!z.string().uuid().safeParse(centerId).success) {
      throw badRequest("centerId phải là UUID hợp lệ");
    }
    if (!DATE_RE.test(fromDate) || !DATE_RE.test(toDate) || fromDate > toDate) {
      throw badRequest("fromDate và toDate phải theo định dạng YYYY-MM-DD");
    }

    assertCenterAccess(actor, centerId, ["center_manager", "super_admin"]);

    const aggregate = await prisma.sale.aggregate({
      where: {
        centerId,
        createdAt: {
          gte: new Date(`${fromDate}T00:00:00.000Z`),
          lte: new Date(`${toDate}T23:59:59.999Z`),
        },
      },
      _count: { id: true },
      _sum: { totalAmount: true },
    });

    res.json({
      centerId,
      fromDate,
      toDate,
      saleCount: aggregate._count.id,
      totalAmount: aggregate._sum.totalAmount ?? 0,
      currency: "VND",
    });
  });

  router.get("/reports/profit", async (req, res) => {
    const actor = requireActor(req);
    const fromDate =
      typeof req.query.fromDate === "string" ? req.query.fromDate : "";
    const toDate =
      typeof req.query.toDate === "string" ? req.query.toDate : "";
    if (!DATE_RE.test(fromDate) || !DATE_RE.test(toDate) || fromDate > toDate) {
      throw badRequest("fromDate và toDate phải theo định dạng YYYY-MM-DD");
    }

    const centerScope = resolveAuthorizedCenters(
      actor,
      {
        centerId:
          typeof req.query.centerId === "string" ? req.query.centerId : undefined,
        centerIds:
          typeof req.query.centerIds === "string" ? req.query.centerIds : undefined,
      },
      ["center_manager", "super_admin"],
    );

    if (centerScope !== null && centerScope.length === 0) {
      return void res.json({
        fromDate,
        toDate,
        currency: "VND",
        totals: {
          posSalesRevenue: 0,
          posCashSales: 0,
          posExternalSales: 0,
          saleCount: 0,
          stockReceiptsCost: 0,
          shiftCashIn: 0,
          shiftCashOut: 0,
          operatingCashIn: 0,
          operatingCashOut: 0,
          netOperatingProfit: 0,
        },
        branches: [],
      });
    }

    const range = {
      gte: new Date(`${fromDate}T00:00:00.000Z`),
      lte: new Date(`${toDate}T23:59:59.999Z`),
    };
    const centerFilter =
      centerScope !== null ? { centerId: { in: centerScope } } : {};

    const [sales, receipts, vouchers] = await Promise.all([
      prisma.sale.findMany({
        where: { ...centerFilter, createdAt: range },
        select: { centerId: true, totalAmount: true, paymentMethod: true },
      }),
      prisma.stockReceipt.findMany({
        where: { ...centerFilter, createdAt: range },
        select: { centerId: true, totalCost: true },
      }),
      prisma.cashVoucher.findMany({
        where: { ...centerFilter, createdAt: range },
        select: { centerId: true, type: true, scope: true, amount: true },
      }),
    ]);

    const centerIds = new Set<string>(centerScope ?? []);
    for (const s of sales) centerIds.add(s.centerId);
    for (const r of receipts) centerIds.add(r.centerId);
    for (const v of vouchers) centerIds.add(v.centerId);

    const blankBranch = (centerId: string) => ({
      centerId,
      posSalesRevenue: 0,
      posCashSales: 0,
      posExternalSales: 0,
      saleCount: 0,
      stockReceiptsCost: 0,
      shiftCashIn: 0,
      shiftCashOut: 0,
      operatingCashIn: 0,
      operatingCashOut: 0,
      netOperatingProfit: 0,
    });

    const branchMap = new Map(
      [...centerIds].map((id) => [id, blankBranch(id)]),
    );

    for (const s of sales) {
      const b = branchMap.get(s.centerId)!;
      b.posSalesRevenue += s.totalAmount;
      b.saleCount += 1;
      if (s.paymentMethod === "CASH") b.posCashSales += s.totalAmount;
      else b.posExternalSales += s.totalAmount;
    }

    for (const r of receipts) {
      const b = branchMap.get(r.centerId)!;
      b.stockReceiptsCost += r.totalCost;
    }

    for (const v of vouchers) {
      const b = branchMap.get(v.centerId)!;
      if (v.scope === "SHIFT") {
        if (v.type === "IN") b.shiftCashIn += v.amount;
        else b.shiftCashOut += v.amount;
      } else {
        if (v.type === "IN") b.operatingCashIn += v.amount;
        else b.operatingCashOut += v.amount;
      }
    }

    const branches = [...branchMap.values()].map((b) => ({
      ...b,
      netOperatingProfit:
        b.posSalesRevenue +
        b.shiftCashIn +
        b.operatingCashIn -
        b.stockReceiptsCost -
        b.shiftCashOut -
        b.operatingCashOut,
    }));

    const totals = branches.reduce(
      (acc, b) => ({
        posSalesRevenue: acc.posSalesRevenue + b.posSalesRevenue,
        posCashSales: acc.posCashSales + b.posCashSales,
        posExternalSales: acc.posExternalSales + b.posExternalSales,
        saleCount: acc.saleCount + b.saleCount,
        stockReceiptsCost: acc.stockReceiptsCost + b.stockReceiptsCost,
        shiftCashIn: acc.shiftCashIn + b.shiftCashIn,
        shiftCashOut: acc.shiftCashOut + b.shiftCashOut,
        operatingCashIn: acc.operatingCashIn + b.operatingCashIn,
        operatingCashOut: acc.operatingCashOut + b.operatingCashOut,
        netOperatingProfit: acc.netOperatingProfit + b.netOperatingProfit,
      }),
      {
        posSalesRevenue: 0,
        posCashSales: 0,
        posExternalSales: 0,
        saleCount: 0,
        stockReceiptsCost: 0,
        shiftCashIn: 0,
        shiftCashOut: 0,
        operatingCashIn: 0,
        operatingCashOut: 0,
        netOperatingProfit: 0,
      },
    );

    res.json({
      fromDate,
      toDate,
      currency: "VND",
      totals,
      branches,
    });
  });

  return router;
}
