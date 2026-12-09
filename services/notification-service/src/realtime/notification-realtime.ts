import { Inject, Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import type { Namespace } from "socket.io";
import { Telemetry } from "../common/telemetry";
import { toView, unreadCounts, type UnreadCounts } from "../notification/notification-view";
import { NOTIFICATION_MODEL, type NotificationDoc } from "../notification/schemas";

export const NOTIFICATION_CREATED = "notification.created";
export const NOTIFICATION_READ_STATE = "notification.read-state";
export const NOTIFICATION_DELETED = "notification.deleted";
export type RealtimeEvent = typeof NOTIFICATION_CREATED | typeof NOTIFICATION_READ_STATE | typeof NOTIFICATION_DELETED;

export const userRoom = (userId: string) => `user:${userId}`;

/**
 * What a read-state push changed, so other tabs update the right rows: the ids marked read by
 * PUT /{id}/read, or `all` after PUT /read-all. Absent on connect and after a delete (totals only).
 */
export type ReadStateChange = { notificationIds: string[] } | { all: true };

/**
 * Server-to-client push over the /notifications namespace (contracts/sockets/notification-event.schema.json).
 *
 * Push is best effort on top of the stored inbox: every method resolves even when the emit fails
 * (logged + notification_realtime_emit_failures_total), so callers may fire and forget without
 * risking the persist or the broker ACK. A user who misses a push gets the state from the
 * read-state sent on (re)connect, or from the web client's fallback poll.
 *
 * One replica is assumed: the room lookup reads this process's adapter. Running several replicas
 * needs the Socket.IO Redis adapter on the namespace, and `online()` must then ask the cluster
 * (or be dropped), otherwise users connected to another replica are skipped.
 */
@Injectable()
export class NotificationRealtime {
  private namespace?: Namespace;
  private clusterAdapter = false;

  constructor(
    @InjectModel(NOTIFICATION_MODEL) private readonly notifications: Model<NotificationDoc>,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  attach(namespace: Namespace | undefined, clusterAdapter = false) {
    this.namespace = namespace;
    this.clusterAdapter = clusterAdapter;
  }

  /** Counts are only queried for recipients that have a socket here, so a large broadcast stays cheap. */
  online(userId: string) {
    return this.namespace?.adapter.rooms.has(userRoom(userId)) ?? false;
  }

  async isOnline(userId: string): Promise<boolean> {
    if (this.clusterAdapter && this.namespace && typeof this.namespace.in === "function") {
      try {
        const sockets = await this.namespace.in(userRoom(userId)).fetchSockets();
        return sockets.length > 0;
      } catch {
        // Fall through to local room check when Redis adapter query fails.
      }
    }
    return this.online(userId);
  }

  counts(userId: string): Promise<UnreadCounts> {
    return unreadCounts(this.notifications, userId);
  }

  /** After IN_APP rows were inserted: one `notification.created` per new row, with the totals after the insert. */
  async notifyCreated(docs: NotificationDoc[]): Promise<void> {
    const inApp = docs.filter((doc) => doc.channel === "IN_APP");
    const onlineFlags = await Promise.all(inApp.map((doc) => this.isOnline(doc.recipientUserId)));
    const targets = inApp.filter((_doc, idx) => onlineFlags[idx]);
    await Promise.all(
      targets.map((doc) =>
        this.guard(NOTIFICATION_CREATED, async () => {
          const counts = await this.counts(doc.recipientUserId);
          this.emit(doc.recipientUserId, NOTIFICATION_CREATED, { notification: toView(doc), ...counts });
        }),
      ),
    );
  }

  /** After PUT read / read-all, so the user's other tabs and devices follow. */
  async notifyReadState(userId: string, change?: ReadStateChange): Promise<void> {
    if (!(await this.isOnline(userId))) return;
    await this.guard(NOTIFICATION_READ_STATE, async () => {
      this.emit(userId, NOTIFICATION_READ_STATE, { ...(await this.counts(userId)), ...change });
    });
  }

  /**
   * After DELETE: `notification.deleted {ids}` so the user's other tabs drop those rows, then
   * `notification.read-state` because deleting an unread notification lowers the totals.
   */
  async notifyDeleted(userId: string, ids: string[]): Promise<void> {
    if (ids.length === 0 || !(await this.isOnline(userId))) return;
    await this.guard(NOTIFICATION_DELETED, async () => {
      this.emit(userId, NOTIFICATION_DELETED, { ids });
    });
    await this.notifyReadState(userId);
  }

  async guard(event: RealtimeEvent, push: () => Promise<void>): Promise<void> {
    try {
      await push();
    } catch (error) {
      this.telemetry.metrics.realtimeEmitFailures.inc({ event });
      this.telemetry.logger.warn({ err: String(error), event }, "notification.realtime.emit_failed");
    }
  }

  private emit(userId: string, event: RealtimeEvent, payload: unknown) {
    if (!this.namespace) return;
    this.namespace.to(userRoom(userId)).emit(event, payload);
    this.telemetry.metrics.realtimeEmitted.inc({ event });
  }
}
