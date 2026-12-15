import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../generated/client";
import {
  assertCenterAccess,
  requireActor,
  resolveAuthorizedCenters,
} from "../../common/auth";
import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  parseWithSchema,
} from "../../common/errors";
import {
  hashPayload,
  readIdempotencyKey,
  runIdempotentTransaction,
} from "../../common/idempotency";

const CreateCashVoucherSchema = z
  .object({
    centerId: z.string().uuid(),
    shiftId: z.string().uuid().optional(),
    type: z.enum(["IN", "OUT"]),
    scope: z.enum(["SHIFT", "OPERATING"]),
    amount: z.number().int().min(1).max(1_000_000_000),
    category: z.string().trim().min(1).max(120),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

function serializeVoucher(v: {
  id: string;
  centerId: string;
  shiftId: string | null;
  type: string;
  scope: string;
  amount: number;
  category: string;
  note: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: Date;
}) {
  return {
    id: v.id,
    centerId: v.centerId,
    shiftId: v.shiftId,
    type: v.type,
    scope: v.scope,
    amount: v.amount,
    category: v.category,
    note: v.note,
    createdBy: v.createdBy,
    createdByName: v.createdByName,
    createdAt: v.createdAt.toISOString(),
  };
}

export function cashbookRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/cash-vouchers", async (req, res) => {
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

    const requestedScope =
      req.query.scope === "SHIFT" || req.query.scope === "OPERATING"
        ? req.query.scope
        : undefined;
    if (actor.role === "staff" && requestedScope === "OPERATING") {
      throw forbidden("Nhân viên không được xem sổ chi phí vận hành của cụm sân");
    }

    const effectiveScope =
      actor.role === "staff" ? "SHIFT" : requestedScope;

    const type =
      req.query.type === "IN" || req.query.type === "OUT"
        ? req.query.type
        : undefined;
    const shiftId =
      typeof req.query.shiftId === "string" && req.query.shiftId
        ? req.query.shiftId
        : undefined;
    if (shiftId && !z.string().uuid().safeParse(shiftId).success) {
      throw badRequest("shiftId không hợp lệ");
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

    const where: Prisma.CashVoucherWhereInput = {
      ...(centerScope !== null ? { centerId: { in: centerScope } } : {}),
      ...(effectiveScope ? { scope: effectiveScope } : {}),
      ...(type ? { type } : {}),
      ...(shiftId ? { shiftId } : {}),
      ...(fromDate || toDate
        ? {
            createdAt: {
              ...(fromDate ? { gte: new Date(`${fromDate}T00:00:00.000Z`) } : {}),
              ...(toDate ? { lte: new Date(`${toDate}T23:59:59.999Z`) } : {}),
            },
          }
        : {}),
    };

    const rows = await prisma.cashVoucher.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: limitRaw + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limitRaw;
    const pageRows = hasMore ? rows.slice(0, limitRaw) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    res.json({
      items: pageRows.map(serializeVoucher),
      nextCursor,
    });
  });

  router.post("/cash-vouchers", async (req, res) => {
    const actor = requireActor(req);
    const key = readIdempotencyKey(req);
    const body = parseWithSchema(CreateCashVoucherSchema, req.body);

    assertCenterAccess(actor, body.centerId, ["staff", "center_manager"]);

    if (actor.role === "staff" && body.scope !== "SHIFT") {
      throw forbidden(
        "Nhân viên chỉ được lập phiếu thu/chi lặt vặt trong ca trực (scope=SHIFT)",
      );
    }

    const outcome = await runIdempotentTransaction(
      prisma,
      {
        scope: "POST:/cash-vouchers",
        actorKey: actor.userId,
        key,
        requestHash: hashPayload(body),
        statusCode: 201,
      },
      async (tx) => {
        let attachedShiftId: string | null = null;
        if (body.scope === "SHIFT") {
          const shift = body.shiftId
            ? await tx.shift.findUnique({ where: { id: body.shiftId } })
            : await tx.shift.findFirst({
                where: { centerId: body.centerId, status: "OPEN" },
              });
          if (!shift || shift.centerId !== body.centerId) {
            throw notFound("Không tìm thấy ca trực đang mở để gắn phiếu thu/chi");
          }
          if (shift.status !== "OPEN") {
            throw conflict(
              "Không thể thêm phiếu thu/chi vào ca đã đóng",
              "SHIFT_CLOSED",
            );
          }
          attachedShiftId = shift.id;
        }

        const created = await tx.cashVoucher.create({
          data: {
            id: randomUUID(),
            centerId: body.centerId,
            shiftId: attachedShiftId,
            type: body.type,
            scope: body.scope,
            amount: body.amount,
            category: body.category,
            note: body.note ?? null,
            createdBy: actor.userId,
            createdByName: actor.name || actor.userId,
          },
        });

        return serializeVoucher(created);
      },
    );

    res.status(outcome.statusCode).json(outcome.body);
  });

  return router;
}
