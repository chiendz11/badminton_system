import { createHash } from "node:crypto";
import type { Request } from "express";
import type { Prisma, PrismaClient } from "../../generated/client";
import { badRequest, conflict } from "./errors";

const IDEM_KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

export function readIdempotencyKey(req: Request): string {
  const key = req.get("idempotency-key")?.trim();
  if (!key) {
    throw badRequest("Thiếu header Idempotency-Key", "MISSING_IDEMPOTENCY_KEY");
  }
  if (!IDEM_KEY_RE.test(key)) {
    throw badRequest("Idempotency-Key không đúng định dạng (8–128 ký tự A-Za-z0-9_-)", "INVALID_IDEMPOTENCY_KEY");
  }
  return key;
}

export function hashPayload(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value ?? {})).digest("hex");
}

export type TxClient = Prisma.TransactionClient;

export async function runIdempotentTransaction<T>(
  prisma: PrismaClient,
  opts: {
    scope: string;
    actorKey: string;
    key: string;
    requestHash: string;
    statusCode: number;
  },
  fn: (tx: TxClient) => Promise<T>,
): Promise<{ statusCode: number; body: T; replayed: boolean }> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.idempotencyRecord.findUnique({
      where: {
        scope_actorKey_key: {
          scope: opts.scope,
          actorKey: opts.actorKey,
          key: opts.key,
        },
      },
    });
    if (existing) {
      if (existing.requestHash !== opts.requestHash) {
        throw conflict(
          "Idempotency-Key đã được dùng cho dữ liệu yêu cầu khác",
          "IDEMPOTENCY_MISMATCH",
        );
      }
      return {
        statusCode: existing.statusCode,
        body: existing.response as T,
        replayed: true,
      };
    }

    const result = await fn(tx);
    await tx.idempotencyRecord.create({
      data: {
        scope: opts.scope,
        actorKey: opts.actorKey,
        key: opts.key,
        requestHash: opts.requestHash,
        statusCode: opts.statusCode,
        response: result as unknown as Prisma.InputJsonValue,
      },
    });

    return {
      statusCode: opts.statusCode,
      body: result,
      replayed: false,
    };
  });
}
