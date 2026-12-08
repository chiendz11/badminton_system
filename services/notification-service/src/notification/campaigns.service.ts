import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import type { Actor } from "@badminton/auth-contracts";
import {
  AUDIENCE_DIRECTORY,
  CENTER_DIRECTORY,
  DependencyUnavailableError,
  type AudienceDirectory,
  type CenterDirectory,
} from "../adapters/directories";
import { Telemetry } from "../common/telemetry";
import { RabbitMqService } from "../consumers/rabbitmq.service";
import { NotificationRealtime } from "../realtime/notification-realtime";
import type { DomainEvent } from "../events/domain-event";
import type { BroadcastNotificationRequest, UrgentNotificationRequest } from "./notification.dto";
import { mapEvent } from "./notification-mapper";
import { NotificationRepository } from "./notification.repository";
import { BROADCAST_CAMPAIGN_MODEL, type BroadcastCampaignDoc } from "./schemas";

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,128}$/;
const STALE_CLAIM_MS = 60_000;

export class NotImplementedYet extends HttpException {
  constructor(message: string) {
    super({ code: "NOT_IMPLEMENTED", message }, 501);
  }
}

function hashRequest(value: Record<string, unknown>) {
  const sorted = Object.keys(value)
    .sort()
    .reduce<Record<string, unknown>>((acc, key) => ((acc[key] = value[key]), acc), {});
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

export function validCalendarDate(value: string) {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

@Injectable()
export class CampaignsService {
  constructor(
    @InjectModel(BROADCAST_CAMPAIGN_MODEL) private readonly campaigns: Model<BroadcastCampaignDoc>,
    @Inject(NotificationRepository) private readonly repository: NotificationRepository,
    @Inject(RabbitMqService) private readonly broker: RabbitMqService,
    @Inject(AUDIENCE_DIRECTORY) private readonly audience: AudienceDirectory,
    @Inject(CENTER_DIRECTORY) private readonly centers: CenterDirectory,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(NotificationRealtime) private readonly realtime: NotificationRealtime,
  ) {}

  private idempotencyKey(value: string | undefined) {
    if (!value || !IDEMPOTENCY_KEY.test(value))
      throw new BadRequestException("Cần Idempotency-Key hợp lệ (8–128 ký tự A-Z, a-z, 0-9, _ hoặc -)");
    return value;
  }

  /** Insert-or-load the campaign for (kind, actor, key); a different body for the same key is a 409. */
  private async claim(kind: "BROADCAST" | "URGENT", actor: Actor, key: string, request: Record<string, unknown>) {
    const requestHash = hashRequest(request);
    const now = new Date();
    const fresh: BroadcastCampaignDoc = {
      _id: randomUUID(),
      kind,
      actorUserId: actor.userId,
      idempotencyKey: key,
      requestHash,
      eventId: randomUUID(),
      request,
      status: "PROCESSING",
      recipientCount: 0,
      response: null,
      createdAt: now,
      updatedAt: now,
    };
    try {
      await this.campaigns.create(fresh);
      return { campaign: fresh, replay: false };
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    const existing = await this.campaigns
      .findOne({ kind, actorUserId: actor.userId, idempotencyKey: key })
      .lean<BroadcastCampaignDoc>();
    if (!existing) throw new ConflictException("Yêu cầu trùng đang được xử lý, vui lòng thử lại");
    if (existing.requestHash !== requestHash)
      throw new ConflictException({
        code: "IDEMPOTENCY_KEY_REUSED",
        message: "Idempotency-Key đã được dùng cho một yêu cầu khác",
      });
    return { campaign: existing, replay: true };
  }

  async broadcast(actor: Actor, rawKey: string | undefined, body: BroadcastNotificationRequest, correlationId: string) {
    const key = this.idempotencyKey(rawKey);
    if (!this.audience.configured)
      throw new NotImplementedYet(
        "Chưa cấu hình Identity (IDENTITY_INTERNAL_URL + M2M) nên không lấy được danh sách người nhận theo targetAudience",
      );
    const request = {
      title: body.title,
      message: body.message,
      targetAudience: body.targetAudience ?? "ALL",
      priority: body.priority ?? "NORMAL",
    };
    const { campaign } = await this.claim("BROADCAST", actor, key, request);
    const response = () => ({
      broadcastId: campaign._id,
      recipientCount: campaign.recipientCount,
      sentAt: new Date(campaign.createdAt).toISOString(),
      status: campaign.status === "SENT" ? ("SENT" as const) : ("QUEUED" as const),
    });
    if (campaign.status === "QUEUED" || campaign.status === "SENT") return response();
    // Re-publishing is safe: the consumer dedupes on the campaign's fixed eventId.
    const event: DomainEvent = {
      id: campaign.eventId,
      type: "notification.broadcast.v1",
      aggregateId: campaign._id,
      createdAt: new Date(campaign.createdAt).toISOString(),
      schemaVersion: 1,
      producer: "notification-service",
      correlationId,
      payload: { broadcastId: campaign._id, ...request },
    };
    try {
      await this.broker.publish(event);
    } catch (error) {
      await this.campaigns.updateOne(
        { _id: campaign._id, status: { $in: ["PROCESSING", "PUBLISH_FAILED"] } },
        { $set: { status: "PUBLISH_FAILED", updatedAt: new Date() } },
      );
      this.telemetry.logger.warn({ err: String(error), broadcastId: campaign._id }, "broadcast.publish.failed");
      throw new ServiceUnavailableException("Không đưa được thông báo vào hàng đợi, vui lòng thử lại");
    }
    await this.campaigns.updateOne(
      { _id: campaign._id, status: { $in: ["PROCESSING", "PUBLISH_FAILED"] } },
      { $set: { status: "QUEUED", updatedAt: new Date() } },
    );
    campaign.status = "QUEUED";
    return response();
  }

  async urgent(actor: Actor, rawKey: string | undefined, body: UrgentNotificationRequest, correlationId: string) {
    const key = this.idempotencyKey(rawKey);
    if (!validCalendarDate(body.date)) throw new BadRequestException("date không phải ngày hợp lệ");
    if (!this.centers.configured)
      throw new NotImplementedYet(
        "Chưa cấu hình M2M tới Booking Core nên không kiểm được quyền cơ sở và danh sách khách",
      );
    const request: Record<string, unknown> = {
      centerId: body.centerId,
      date: body.date,
      courtIds: body.courtIds ?? [],
      title: body.title,
      message: body.message,
      actionRequired: body.actionRequired ?? "NOTICE_ONLY",
    };
    const { campaign, replay } = await this.claim("URGENT", actor, key, request);
    if (campaign.status === "DELIVERED" && campaign.response) return campaign.response;
    if (replay && Date.now() - new Date(campaign.updatedAt).getTime() < STALE_CLAIM_MS)
      throw new ConflictException("Yêu cầu với Idempotency-Key này đang được xử lý");
    const release = () => this.campaigns.deleteOne({ _id: campaign._id, status: "PROCESSING" }).catch(() => undefined);

    let userIds: string[];
    try {
      const ownership = await this.centers.ownership(
        body.centerId,
        actor.role === "center_manager" ? actor.userId : undefined,
      );
      if (!ownership) throw new NotFoundException("Không tìm thấy cơ sở");
      if (actor.role !== "super_admin" && ownership.isManager !== true)
        throw new ForbiddenException("Bạn không quản lý cơ sở này");
      const customers = await this.centers.customersOn(body.centerId, body.date);
      if (!customers) throw new NotFoundException("Không tìm thấy cơ sở");
      userIds = customers;
    } catch (error) {
      await release();
      if (error instanceof DependencyUnavailableError)
        throw new ServiceUnavailableException("Không kiểm tra được cơ sở với Booking Core, vui lòng thử lại");
      throw error;
    }

    const now = new Date();
    const event: DomainEvent = {
      id: campaign.eventId,
      type: "notification.urgent.v1",
      aggregateId: campaign._id,
      createdAt: now.toISOString(),
      schemaVersion: 1,
      producer: "notification-service",
      correlationId,
      payload: {
        urgentId: campaign._id,
        centerId: body.centerId,
        date: body.date,
        title: body.title,
        message: body.message,
        impactedBookingsCount: userIds.length,
      },
    };
    const drafts = mapEvent(event, { urgentRecipientUserIds: userIds });
    const docs = this.repository.buildDocuments(event, drafts, now);
    const inserted = await this.repository.insertNew(docs);
    for (const doc of docs)
      this.telemetry.metrics.notificationsCreated.inc({ channel: doc.channel, priority: doc.priority });
    // Pushed while the request completes; a failed push never fails the delivery.
    void this.realtime.notifyCreated(inserted);
    // Our own consumer will see the event below and must not deliver it twice.
    await this.repository.markProcessed(event, drafts.length, now);
    const response = {
      urgentId: campaign._id,
      centerId: body.centerId,
      impactedBookingsCount: userIds.length,
      sentAt: now.toISOString(),
      status: "DELIVERED" as const,
    };
    await this.campaigns.updateOne(
      { _id: campaign._id },
      { $set: { status: "DELIVERED", response, recipientCount: drafts.length, updatedAt: now } },
    );
    try {
      await this.broker.publish(event);
    } catch (error) {
      // Delivery already happened; the event is informational for other consumers.
      this.telemetry.logger.warn({ err: String(error), urgentId: campaign._id }, "urgent.publish.failed");
    }
    return response;
  }
}
