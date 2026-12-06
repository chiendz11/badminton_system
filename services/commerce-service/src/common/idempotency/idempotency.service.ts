import { createHash } from "node:crypto";
import { BadRequestException, ConflictException, Injectable } from "@nestjs/common";
import type { Prisma } from "../../../generated/client";

const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9_-]{8,128}$/;

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalize(entry);
      }
    }
    return sorted;
  }
  return value;
}

@Injectable()
export class IdempotencyService {
  validateKey(rawKey: string | undefined): string {
    if (!rawKey || !IDEMPOTENCY_KEY_REGEX.test(rawKey.trim())) {
      throw new BadRequestException({
        code: "VALIDATION_ERROR",
        message: "Header Idempotency-Key bắt buộc (8..128 ký tự [A-Za-z0-9_-])",
      });
    }
    return rawKey.trim();
  }

  hashPayload(payload: unknown): string {
    const normalized = JSON.stringify(canonicalize(payload));
    return createHash("sha256").update(normalized).digest("hex");
  }

  async findReplay<T>(
    tx: Prisma.TransactionClient,
    params: {
      actorId: string;
      operation: string;
      idempotencyKey: string;
      requestHash: string;
    },
  ): Promise<{ status: number; body: T } | null> {
    const existing = await tx.idempotencyRecord.findUnique({
      where: {
        actorId_operation_idempotencyKey: {
          actorId: params.actorId,
          operation: params.operation,
          idempotencyKey: params.idempotencyKey,
        },
      },
    });

    if (!existing) return null;

    if (existing.requestHash !== params.requestHash) {
      throw new ConflictException({
        code: "IDEMPOTENCY_CONFLICT",
        message: "Idempotency-Key đã được sử dụng với nội dung yêu cầu khác",
      });
    }

    return {
      status: existing.responseStatus,
      body: existing.responseBody as T,
    };
  }

  async saveResult(
    tx: Prisma.TransactionClient,
    params: {
      actorId: string;
      operation: string;
      idempotencyKey: string;
      requestHash: string;
      responseStatus: number;
      responseBody: unknown;
    },
  ): Promise<void> {
    await tx.idempotencyRecord.create({
      data: {
        actorId: params.actorId,
        operation: params.operation,
        idempotencyKey: params.idempotencyKey,
        requestHash: params.requestHash,
        responseStatus: params.responseStatus,
        responseBody: JSON.parse(
          JSON.stringify(params.responseBody),
        ) as Prisma.InputJsonValue,
      },
    });
  }
}