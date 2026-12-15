import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../generated/client";
import {
  assertCenterAccess,
  requireActor,
  resolveAuthorizedCenters,
} from "../../common/auth";
import { badRequest, conflict, notFound, parseWithSchema } from "../../common/errors";
import {
  hashPayload,
  readIdempotencyKey,
  runIdempotentTransaction,
  type TxClient,
} from "../../common/idempotency";

const OpenShiftSchema = z
  .object({
    centerId: z.string().uuid(),
    openingCash: z.number().int().min(0).max(1_000_000_000),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

const CloseShiftSchema = z
  .object({
    actualCash: z.number().int().min(0).max(1_000_000_000),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

const COURT_CASH_CATEGORY = "Thu tiền sân tại quầy";

async function computeShiftView(
  db: PrismaClient | TxClient,
  shift: {
    id: string;
    centerId: string;
    staffId: string;
    staffName: string;
    status: string;
    openingCash: number;
    actualCash: number | null;
    expectedCash: number | null;
    discrepancy: number | null;
    note: string | null;
    openedAt: Date;
    closedAt: Date | null;
  },
) {
  const [sales, vouchers] = await Promise.all([
    db.sale.findMany({
      where: { shiftId: shift.id, paymentMethod: "CASH" },
      select: { totalAmount: true },
    }),
    db.cashVoucher.findMany({
      where: { shiftId: shift.id, scope: "SHIFT" },
      select: { type: true, amount: true, category: true },
    }),
  ]);

  const cashSales = sales.reduce((sum, s) => sum + s.totalAmount, 0);
  let courtCashIn = 0;
  let manualCashIn = 0;
  let manualCashOut = 0;
  for (const v of vouchers) {
    if (v.type === "IN") {
      if (v.category === COURT_CASH_CATEGORY) courtCashIn += v.amount;
      else manualCashIn += v.amount;
    } else {
      manualCashOut += v.amount;
    }
  }

  const computedExpected =
    shift.openingCash + cashSales + courtCashIn + manualCashIn - manualCashOut;
  const expectedCash =
    shift.status === "CLOSED" && shift.expectedCash !== null
      ? shift.expectedCash
      : computedExpected;

  return {
    id: shift.id,
    centerId: shift.centerId,
    staffId: shift.staffId,
    staffName: shift.staffName,
    status: shift.status,
    openingCash: shift.openingCash,
    cashSales,
    courtCashIn,
    manualCashIn,
    manualCashOut,
    expectedCash,
    actualCash: shift.actualCash,
    discrepancy: shift.discrepancy,
    note: shift.note,
    openedAt: shift.openedAt.toISOString(),
    closedAt: shift.closedAt ? shift.closedAt.toISOString() : null,
  };
}

export function shiftRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/shifts/current", async (req, res) => {
    const actor = requireActor(req);
    const centerId =
      typeof req.query.centerId === "string" ? req.query.centerId : "";
    if (!z.string().uuid().safeParse(centerId).success) {
      throw badRequest("centerId phải là UUID hợp lệ");
    }
    assertCenterAccess(actor, centerId, ["staff", "center_manager", "super_admin"]);

    const openShift = await prisma.shift.findFirst({
      where: { centerId, status: "OPEN" },
      orderBy: { openedAt: "desc" },
    });

    res.json({
      shift: openShift ? await computeShiftView(prisma, openShift) : null,
    });
  });

  router.get("/shifts", async (req, res) => {
    const actor = requireActor(req);
    const centerScope = resolveAuthorizedCenters(
      actor,
      {
        centerId:
          typeof req.query.centerId === "string" ? req.query.centerId : undefined,
        centerIds:
          typeof req.query.centerIds === "string" ? req.query.centerIds : undefined,
      },
      ["staff", "center_manager", "super_admin"],
    );

    if (centerScope !== null && centerScope.length === 0) {
      return void res.json({ items: [], nextCursor: null });
    }

    const status =
      req.query.status === "OPEN" || req.query.status === "CLOSED"
        ? req.query.status
        : undefined;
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

    const where: Prisma.ShiftWhereInput = {
      ...(centerScope !== null ? { centerId: { in: centerScope } } : {}),
      ...(status ? { status } : {}),
      ...(fromDate || toDate
        ? {
            openedAt: {
              ...(fromDate ? { gte: new Date(`${fromDate}T00:00:00.000Z`) } : {}),
              ...(toDate ? { lte: new Date(`${toDate}T23:59:59.999Z`) } : {}),
            },
          }
        : {}),
    };

    const rows = await prisma.shift.findMany({
      where,
      orderBy: [{ openedAt: "desc" }, { id: "asc" }],
      take: limitRaw + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limitRaw;
    const pageRows = hasMore ? rows.slice(0, limitRaw) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    const items = await Promise.all(
      pageRows.map((row) => computeShiftView(prisma, row)),
    );
    res.json({ items, nextCursor });
  });

  router.post("/shifts/open", async (req, res) => {
    const actor = requireActor(req);
    const key = readIdempotencyKey(req);
    const body = parseWithSchema(OpenShiftSchema, req.body);

    assertCenterAccess(actor, body.centerId, ["staff", "center_manager"]);

    const outcome = await runIdempotentTransaction(
      prisma,
      {
        scope: "POST:/shifts/open",
        actorKey: actor.userId,
        key,
        requestHash: hashPayload(body),
        statusCode: 201,
      },
      async (tx) => {
        const existingOpen = await tx.shift.findFirst({
          where: { centerId: body.centerId, status: "OPEN" },
        });
        if (existingOpen) {
          throw conflict(
            "Chi nhánh này đang có một ca trực mở; vui lòng đóng ca hiện tại trước",
            "SHIFT_ALREADY_OPEN",
          );
        }

        const shift = await tx.shift.create({
          data: {
            id: randomUUID(),
            centerId: body.centerId,
            staffId: actor.userId,
            staffName: actor.name || actor.userId,
            status: "OPEN",
            openingCash: body.openingCash,
            note: body.note ?? null,
          },
        });

        return computeShiftView(tx, shift);
      },
    );

    res.status(outcome.statusCode).json(outcome.body);
  });

  router.post("/shifts/:shiftId/close", async (req, res) => {
    const actor = requireActor(req);
    const shiftId = req.params.shiftId;
    if (!z.string().uuid().safeParse(shiftId).success) {
      throw badRequest("shiftId không hợp lệ");
    }
    const key = readIdempotencyKey(req);
    const body = parseWithSchema(CloseShiftSchema, req.body);

    const existing = await prisma.shift.findUnique({ where: { id: shiftId } });
    if (!existing) throw notFound("Không tìm thấy ca trực");
    assertCenterAccess(actor, existing.centerId, ["staff", "center_manager"]);

    const outcome = await runIdempotentTransaction(
      prisma,
      {
        scope: `POST:/shifts/${shiftId}/close`,
        actorKey: actor.userId,
        key,
        requestHash: hashPayload(body),
        statusCode: 200,
      },
      async (tx) => {
        const current = await tx.shift.findUnique({ where: { id: shiftId } });
        if (!current) throw notFound("Không tìm thấy ca trực");
        assertCenterAccess(actor, current.centerId, ["staff", "center_manager"]);
        if (current.status !== "OPEN") {
          throw conflict("Ca trực này đã được đóng trước đó", "SHIFT_ALREADY_CLOSED");
        }

        const liveTotals = await computeShiftView(tx, current);
        const expectedCash = liveTotals.expectedCash;
        const discrepancy = body.actualCash - expectedCash;

        const closed = await tx.shift.update({
          where: { id: shiftId },
          data: {
            status: "CLOSED",
            actualCash: body.actualCash,
            expectedCash,
            discrepancy,
            note: body.note ?? current.note,
            closedAt: new Date(),
          },
        });

        return computeShiftView(tx, closed);
      },
    );

    res.status(outcome.statusCode).json(outcome.body);
  });

  return router;
}
