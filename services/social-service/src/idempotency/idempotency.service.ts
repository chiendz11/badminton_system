import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { createHash } from "node:crypto";
import { AppError } from "../common/http/app-error";
import { isDuplicateKey, MODELS, type IdempotencyDoc } from "../persistence/schemas";

const STALE_PENDING_MS = 30_000;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (value && typeof value === "object")
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((key) => JSON.stringify(key) + ":" + canonical((value as Record<string, unknown>)[key]))
        .join(",") +
      "}"
    );
  return JSON.stringify(value) ?? "null";
}

/**
 * Idempotency-Key store for POST /friendships and POST /conversations: same actor+key+body replays the
 * first response, a different body gets 409. Records expire after IDEMPOTENCY_TTL_SECONDS (default 24h).
 */
@Injectable()
export class IdempotencyService {
  constructor(@InjectModel(MODELS.Idempotency) private readonly records: Model<IdempotencyDoc>) {}

  async run<T>(actorUserId: string, operation: string, key: string, body: unknown, execute: () => Promise<T>): Promise<T> {
    const requestHash = createHash("sha256").update(canonical(body)).digest("hex");
    const identity = { actorUserId, operation, key };
    try {
      await this.records.create({ ...identity, requestHash, state: "PENDING", createdAt: new Date() });
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const existing = await this.records.findOne(identity).lean<IdempotencyDoc>();
      if (!existing) throw new AppError(409, "IDEMPOTENCY_IN_PROGRESS", "Yêu cầu đang được xử lý, vui lòng thử lại");
      if (existing.requestHash !== requestHash)
        throw new AppError(409, "IDEMPOTENCY_KEY_REUSED", "Idempotency-Key đã dùng cho yêu cầu khác");
      if (existing.state === "DONE") return existing.responseBody as T;
      // A PENDING record older than the takeover window belongs to a crashed attempt. The operations
      // guarded here are naturally idempotent, so the retry may safely run them again.
      const takenOver = await this.records.updateOne(
        { ...identity, state: "PENDING", createdAt: { $lt: new Date(Date.now() - STALE_PENDING_MS) } },
        { $set: { createdAt: new Date() } },
      );
      if (takenOver.modifiedCount !== 1)
        throw new AppError(409, "IDEMPOTENCY_IN_PROGRESS", "Yêu cầu đang được xử lý, vui lòng thử lại");
    }
    try {
      const result = await execute();
      await this.records.updateOne(identity, { $set: { state: "DONE", responseStatus: 201, responseBody: result } });
      return result;
    } catch (error) {
      await this.records.deleteOne({ ...identity, state: "PENDING" }).catch(() => undefined);
      throw error;
    }
  }
}
