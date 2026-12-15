import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../../generated/client";
import {
  assertCenterAccess,
  assertRoles,
  requireActor,
  resolveAuthorizedCenters,
} from "../../common/auth";
import { badRequest, notFound, parseWithSchema } from "../../common/errors";
import {
  hashPayload,
  readIdempotencyKey,
  runIdempotentTransaction,
} from "../../common/idempotency";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const CreateContractSchema = z
  .object({
    centerId: z.string().uuid(),
    managerId: z.string().trim().min(1).max(128),
    packageType: z.enum(["MONTHLY_3", "MONTHLY_6", "YEARLY_1"]),
    startDate: z.string().regex(DATE_RE),
    endDate: z.string().regex(DATE_RE),
    monthlyFee: z.number().int().min(0).max(1_000_000_000),
  })
  .strict()
  .refine((v) => v.endDate >= v.startDate, "endDate phải >= startDate");

const UpdateContractStatusSchema = z
  .object({
    status: z.enum(["ACTIVE", "EXPIRED", "SUSPENDED"]),
    reason: z.string().trim().min(1).max(1000),
  })
  .strict();

function serializeContract(c: {
  id: string;
  centerId: string;
  managerId: string;
  packageType: string;
  startDate: string;
  endDate: string;
  monthlyFee: number;
  status: string;
  createdAt: Date;
}) {
  return {
    id: c.id,
    centerId: c.centerId,
    managerId: c.managerId,
    packageType: c.packageType,
    startDate: c.startDate,
    endDate: c.endDate,
    monthlyFee: c.monthlyFee,
    status: c.status,
    createdAt: c.createdAt.toISOString(),
  };
}

export function partnerContractRouter(prisma: PrismaClient) {
  const router = Router();

  router.get("/partner-contracts", async (req, res) => {
    const actor = requireActor(req);
    const centerScope = resolveAuthorizedCenters(
      actor,
      {
        centerId:
          typeof req.query.centerId === "string" ? req.query.centerId : undefined,
      },
      ["center_manager", "super_admin"],
    );

    if (centerScope !== null && centerScope.length === 0) {
      return void res.json({ items: [], nextCursor: null });
    }

    const limitRaw = req.query.limit ? Number(req.query.limit) : 20;
    if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 100) {
      throw badRequest("limit phải nằm trong khoảng 1..100");
    }
    const cursor =
      typeof req.query.cursor === "string" && req.query.cursor
        ? req.query.cursor
        : undefined;

    const rows = await prisma.partnerContract.findMany({
      where: centerScope !== null ? { centerId: { in: centerScope } } : undefined,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: limitRaw + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > limitRaw;
    const pageRows = hasMore ? rows.slice(0, limitRaw) : rows;
    const nextCursor = hasMore ? pageRows[pageRows.length - 1].id : null;

    res.json({
      items: pageRows.map(serializeContract),
      nextCursor,
    });
  });

  router.post("/partner-contracts", async (req, res) => {
    const actor = requireActor(req);
    assertRoles(actor, ["super_admin"]);
    const key = readIdempotencyKey(req);
    const body = parseWithSchema(CreateContractSchema, req.body);

    const outcome = await runIdempotentTransaction(
      prisma,
      {
        scope: "POST:/partner-contracts",
        actorKey: actor.userId,
        key,
        requestHash: hashPayload(body),
        statusCode: 201,
      },
      async (tx) => {
        const created = await tx.partnerContract.create({
          data: {
            id: randomUUID(),
            centerId: body.centerId,
            managerId: body.managerId,
            packageType: body.packageType,
            startDate: body.startDate,
            endDate: body.endDate,
            monthlyFee: body.monthlyFee,
            status: "ACTIVE",
          },
        });
        return serializeContract(created);
      },
    );

    res.status(outcome.statusCode).json(outcome.body);
  });

  router.get("/partner-contracts/:contractId", async (req, res) => {
    const actor = requireActor(req);
    const contractId = req.params.contractId;
    if (!z.string().uuid().safeParse(contractId).success) {
      throw badRequest("contractId không hợp lệ");
    }

    const contract = await prisma.partnerContract.findUnique({
      where: { id: contractId },
    });
    if (!contract) throw notFound("Không tìm thấy hợp đồng đối tác");
    assertCenterAccess(actor, contract.centerId, ["center_manager", "super_admin"]);

    res.json(serializeContract(contract));
  });

  router.patch("/partner-contracts/:contractId/status", async (req, res) => {
    const actor = requireActor(req);
    assertRoles(actor, ["super_admin"]);
    const contractId = req.params.contractId;
    if (!z.string().uuid().safeParse(contractId).success) {
      throw badRequest("contractId không hợp lệ");
    }
    const key = readIdempotencyKey(req);
    const body = parseWithSchema(UpdateContractStatusSchema, req.body);

    const outcome = await runIdempotentTransaction(
      prisma,
      {
        scope: `PATCH:/partner-contracts/${contractId}/status`,
        actorKey: actor.userId,
        key,
        requestHash: hashPayload(body),
        statusCode: 200,
      },
      async (tx) => {
        const existing = await tx.partnerContract.findUnique({
          where: { id: contractId },
        });
        if (!existing) throw notFound("Không tìm thấy hợp đồng đối tác");
        const updated = await tx.partnerContract.update({
          where: { id: contractId },
          data: {
            status: body.status,
            statusReason: body.reason,
          },
        });
        return serializeContract(updated);
      },
    );

    res.status(outcome.statusCode).json(outcome.body);
  });

  return router;
}
