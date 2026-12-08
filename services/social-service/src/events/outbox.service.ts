import { Inject, Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import { randomUUID } from "node:crypto";
import { positiveInt } from "../common/config/environment";
import { Telemetry } from "../common/observability/telemetry";
import { MODELS, type OutboxDoc } from "../persistence/schemas";
import { buildEnvelope, type DomainEventEnvelope } from "./envelope";
import { EVENT_PUBLISHER, type EventPublisher } from "./event-bus";

const MAX_ATTEMPTS = 20;

/**
 * Mongo outbox. Writes are not in a transaction with the business document (standalone Mongo has no
 * transactions); instead each event has a stable dedupeKey and is upserted after the business write.
 * A client retry (same clientMessageId / Idempotency-Key) re-runs the upsert, closing the crash gap.
 */
@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private flushing = false;

  constructor(
    @InjectModel(MODELS.Outbox) private readonly outbox: Model<OutboxDoc>,
    @Inject(EVENT_PUBLISHER) private readonly publisher: EventPublisher,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  onModuleInit() {
    if (!process.env.RABBITMQ_URL) {
      this.telemetry.logger.info("outbox.relay.disabled_without_rabbitmq_url");
      return;
    }
    const interval = positiveInt(process.env.OUTBOX_POLL_INTERVAL_MS, 1000, 200);
    this.timer = setInterval(() => void this.flush().catch(() => undefined), interval);
    this.timer.unref();
  }

  async onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    await this.publisher.close?.();
  }

  async record(input: {
    dedupeKey: string;
    type: string;
    aggregateId: string;
    correlationId: string;
    payload: Record<string, unknown>;
  }): Promise<void> {
    await this.outbox.updateOne(
      { dedupeKey: input.dedupeKey },
      {
        $setOnInsert: {
          id: randomUUID(),
          dedupeKey: input.dedupeKey,
          type: input.type,
          aggregateId: input.aggregateId,
          correlationId: input.correlationId.slice(0, 128) || "social-service",
          payload: input.payload,
          createdAt: new Date(),
          publishedAt: null,
          attempts: 0,
        },
      },
      { upsert: true },
    );
  }

  envelopeOf(row: OutboxDoc): DomainEventEnvelope {
    return buildEnvelope({
      id: row.id,
      type: row.type,
      aggregateId: row.aggregateId,
      correlationId: row.correlationId,
      payload: row.payload,
      createdAt: row.createdAt,
    });
  }

  async pendingCount(): Promise<number> {
    return this.outbox.countDocuments({ publishedAt: null });
  }

  async flush(limit = 50): Promise<number> {
    if (this.flushing) return 0;
    this.flushing = true;
    let published = 0;
    try {
      const rows = await this.outbox
        .find({ publishedAt: null, attempts: { $lt: MAX_ATTEMPTS } })
        .sort({ attempts: 1, createdAt: 1 })
        .limit(limit)
        .lean<OutboxDoc[]>();
      for (const row of rows) {
        try {
          await this.publisher.publish(this.envelopeOf(row));
          await this.outbox.updateOne({ id: row.id, publishedAt: null }, { $set: { publishedAt: new Date() } });
          published += 1;
        } catch (err) {
          await this.outbox.updateOne({ id: row.id }, { $inc: { attempts: 1 } });
          this.telemetry.logger.warn({ err, eventId: row.id, type: row.type }, "outbox.publish.failed");
          break;
        }
      }
      return published;
    } finally {
      this.flushing = false;
    }
  }
}
