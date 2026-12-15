import { randomUUID } from "node:crypto";
import type { Prisma } from "../../generated/client";
import type { TxClient } from "./idempotency";

export async function recordSaleCreated(
  tx: TxClient,
  input: {
    saleId: string;
    centerId: string;
    totalAmount: number;
    correlationId: string;
  },
) {
  const now = new Date().toISOString();
  const id = randomUUID();
  const envelope = {
    id,
    type: "commerce.sale-created.v1",
    aggregateId: input.saleId,
    createdAt: now,
    schemaVersion: 1,
    producer: "commerce-service",
    correlationId: input.correlationId,
    payload: {
      saleId: input.saleId,
      centerId: input.centerId,
      totalAmount: input.totalAmount,
      currency: "VND",
    },
  };
  await tx.outboxEvent.create({
    data: {
      id,
      type: envelope.type,
      aggregateId: input.saleId,
      correlationId: input.correlationId,
      payload: envelope as unknown as Prisma.InputJsonValue,
    },
  });
  return envelope;
}

export async function recordLowStockAlert(
  tx: TxClient,
  input: {
    productId: string;
    centerId: string;
    managerId: string;
    currentStock: number;
    threshold: number;
    correlationId: string;
  },
) {
  const now = new Date().toISOString();
  const id = randomUUID();
  const envelope = {
    id,
    type: "commerce.low-stock-alert.v1",
    aggregateId: input.productId,
    createdAt: now,
    schemaVersion: 1,
    producer: "commerce-service",
    correlationId: input.correlationId,
    payload: {
      productId: input.productId,
      centerId: input.centerId,
      managerId: input.managerId,
      currentStock: input.currentStock,
      threshold: input.threshold,
    },
  };
  await tx.outboxEvent.create({
    data: {
      id,
      type: envelope.type,
      aggregateId: input.productId,
      correlationId: input.correlationId,
      payload: envelope as unknown as Prisma.InputJsonValue,
    },
  });
  return envelope;
}
