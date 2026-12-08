import { Inject, Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import {
  AUDIENCE_DIRECTORY,
  CENTER_DIRECTORY,
  DirectoryUnavailableError,
  SUPER_ADMIN_DIRECTORY,
  type AudienceDirectory,
  type CenterDirectory,
  type SuperAdminDirectory,
} from "../adapters/directories";
import { Telemetry } from "../common/telemetry";
import { parseDomainEvent, type DomainEvent } from "../events/domain-event";
import { mapEvent, type RecipientContext } from "../notification/notification-mapper";
import { NotificationRepository } from "../notification/notification.repository";
import { NotificationRealtime } from "../realtime/notification-realtime";
import { BROADCAST_CAMPAIGN_MODEL, type BroadcastCampaignDoc } from "../notification/schemas";

/** The message can never succeed as-is; reject it to the DLQ without retrying. */
export class PermanentEventError extends Error {
  constructor(
    message: string,
    readonly reason: string,
    readonly eventId?: string,
    readonly eventType?: string,
  ) {
    super(message);
  }
}

/** A dependency or ordering gap that may resolve on a later attempt. */
export class TransientEventError extends Error {}

export type ProcessOutcome = { status: "processed" | "duplicate"; event: DomainEvent; recipients: number };

@Injectable()
export class EventProcessor {
  constructor(
    @Inject(NotificationRepository) private readonly repository: NotificationRepository,
    @Inject(SUPER_ADMIN_DIRECTORY) private readonly superAdmins: SuperAdminDirectory,
    @Inject(AUDIENCE_DIRECTORY) private readonly audience: AudienceDirectory,
    @Inject(CENTER_DIRECTORY) private readonly centers: CenterDirectory,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(NotificationRealtime) private readonly realtime: NotificationRealtime,
    @InjectModel(BROADCAST_CAMPAIGN_MODEL) private readonly campaigns: Model<BroadcastCampaignDoc>,
  ) {}

  parse(raw: Buffer): DomainEvent {
    try {
      return parseDomainEvent(raw);
    } catch (error) {
      const e = error as { message: string; eventId?: string; eventType?: string };
      throw new PermanentEventError(e.message, "invalid_schema", e.eventId, e.eventType);
    }
  }

  /**
   * Persist everything for one event. Safe to run more than once for the same
   * event: notifications are keyed by (eventId, recipientUserId, channel) and the
   * inbox row is written last, so a crash before ACK only causes a no-op replay.
   */
  async process(raw: Buffer): Promise<ProcessOutcome> {
    const event = this.parse(raw);
    if (await this.repository.isProcessed(event.id))
      return { status: "duplicate", event, recipients: 0 };
    const stop = this.telemetry.metrics.processingSeconds.startTimer({ type: event.type });
    const now = new Date();
    const context = await this.resolve(event);
    const drafts = mapEvent(event, context);
    if (event.type === "booking.pass-created.v1") {
      const p = event.payload as { postId: string; sellerUserId: string; bookingId: string };
      await this.repository.rememberPassPost(p.postId, p.sellerUserId, p.bookingId, now);
    }
    const docs = this.repository.buildDocuments(event, drafts, now);
    const inserted = await this.repository.insertNew(docs);
    for (const doc of docs)
      this.telemetry.metrics.notificationsCreated.inc({ channel: doc.channel, priority: doc.priority });
    if (event.type === "notification.broadcast.v1") {
      const p = event.payload as { broadcastId: string };
      await this.campaigns.updateOne(
        { _id: p.broadcastId, kind: "BROADCAST" },
        { $set: { status: "SENT", recipientCount: drafts.length, updatedAt: now } },
      );
    }
    await this.repository.markProcessed(event, drafts.length, now);
    stop();
    // Best effort and never awaited: a failed push must not delay or fail the ACK.
    void this.realtime.notifyCreated(inserted);
    return { status: "processed", event, recipients: drafts.length };
  }

  private async resolve(event: DomainEvent): Promise<RecipientContext> {
    const p = event.payload as Record<string, any>;
    switch (event.type) {
      case "content.news-submitted.v1":
      case "content.review-reported.v1":
      case "booking.payment-reconciliation.v1": {
        const superAdminUserIds = await this.superAdmins.listSuperAdminUserIds();
        if (superAdminUserIds.length === 0)
          this.telemetry.metrics.unresolvedRecipients.inc({ type: event.type, reason: "no_super_admins" });
        return { superAdminUserIds };
      }
      case "booking.pass-closed.v1": {
        const seller = await this.repository.passPostSeller(p.postId);
        // pass-created may still be in flight (or retried); let backoff wait for it.
        if (!seller) throw new TransientEventError(`Chưa biết người bán của bài pass ${p.postId}`);
        return { passPostSellerUserId: seller };
      }
      case "notification.broadcast.v1": {
        if (!this.audience.configured)
          throw new PermanentEventError(
            "Audience directory is not configured",
            "audience_directory_unavailable",
            event.id,
            event.type,
          );
        return { audienceUserIds: await this.audience.listUserIds(p.targetAudience) };
      }
      case "notification.urgent.v1": {
        if (!this.centers.configured)
          throw new PermanentEventError(
            "Booking Core client is not configured",
            "center_directory_unavailable",
            event.id,
            event.type,
          );
        try {
          const userIds = await this.centers.customersOn(p.centerId, p.date);
          return { urgentRecipientUserIds: userIds ?? [] };
        } catch (error) {
          if (error instanceof DirectoryUnavailableError)
            throw new PermanentEventError(error.message, "center_directory_unavailable", event.id, event.type);
          throw error;
        }
      }
      default:
        return {};
    }
  }
}
