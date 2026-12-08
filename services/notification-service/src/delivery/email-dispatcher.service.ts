import { Inject, Injectable, OnApplicationBootstrap, OnApplicationShutdown } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import type { Model } from "mongoose";
import nodemailer from "nodemailer";
import { EMAIL_DIRECTORY, type EmailDirectory, type EmailLookup } from "../adapters/directories";
import { NOTIFICATION_CONFIG, type NotificationConfig } from "../config";
import { Telemetry } from "../common/telemetry";
import { NotificationRepository } from "../notification/notification.repository";
import { NOTIFICATION_MODEL, type NotificationDoc } from "../notification/schemas";

export const MAIL_SENDER = Symbol("MAIL_SENDER");

export interface MailSender {
  readonly configured: boolean;
  send(mail: { to: string; subject: string; text: string }): Promise<void>;
}

export class SmtpMailSender implements MailSender {
  readonly configured = true;
  private readonly transport;
  constructor(private readonly options: { host: string; port: number; from: string }) {
    this.transport = nodemailer.createTransport({
      host: options.host,
      port: options.port,
      secure: false,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10_000,
    });
  }
  async send(mail: { to: string; subject: string; text: string }) {
    await this.transport.sendMail({ from: this.options.from, ...mail });
  }
}

export class DisabledMailSender implements MailSender {
  readonly configured = false;
  async send(): Promise<void> {
    throw new Error("SMTP is not configured");
  }
}

const LEASE_MS = 60_000;

/**
 * Sends EMAIL-channel notifications (URGENT only, D10) outside the consumer path,
 * so SMTP outages never block in-app delivery or RabbitMQ ACKs. Rows are claimed
 * with a lease, retried with exponential backoff and recorded in DeliveryAttempt.
 */
@Injectable()
export class EmailDispatcher implements OnApplicationBootstrap, OnApplicationShutdown {
  private timer?: NodeJS.Timeout;
  private running?: Promise<number>;

  constructor(
    @InjectModel(NOTIFICATION_MODEL) private readonly notifications: Model<NotificationDoc>,
    @Inject(NotificationRepository) private readonly repository: NotificationRepository,
    @Inject(EMAIL_DIRECTORY) private readonly emails: EmailDirectory,
    @Inject(MAIL_SENDER) private readonly sender: MailSender,
    @Inject(NOTIFICATION_CONFIG) private readonly config: NotificationConfig,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  onApplicationBootstrap() {
    if (!this.sender.configured) {
      this.telemetry.logger.warn("email.dispatcher.disabled: SMTP_HOST is not set");
      return;
    }
    this.timer = setInterval(() => void this.tick(), this.config.email.intervalMs);
    this.timer.unref();
  }

  private tick() {
    this.running ??= this.drain()
      .catch((error) => {
        this.telemetry.logger.warn({ err: String(error) }, "email.dispatcher.failed");
        return 0;
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  /** Processes due rows until none is left; returns how many rows were handled. */
  async drain(limit = 100): Promise<number> {
    let handled = 0;
    while (handled < limit) {
      const now = new Date();
      const row = await this.notifications.findOneAndUpdate(
        { channel: "EMAIL", deliveryStatus: "PENDING", nextAttemptAt: { $lte: now } },
        { $set: { nextAttemptAt: new Date(now.getTime() + LEASE_MS) }, $inc: { deliveryAttempts: 1 } },
        { sort: { nextAttemptAt: 1 }, new: true },
      );
      if (!row) break;
      handled++;
      await this.deliver(row);
    }
    return handled;
  }

  private async deliver(row: NotificationDoc) {
    const attempt = row.deliveryAttempts;
    const finish = async (
      set: Partial<NotificationDoc>,
      outcome: "SENT" | "FAILED" | "SKIPPED" | "RETRY",
      error: string | null,
    ) => {
      await this.notifications.updateOne({ _id: row._id, deliveryStatus: "PENDING" }, { $set: set });
      this.telemetry.metrics.emailDeliveries.inc({ outcome: outcome.toLowerCase() });
      await this.repository
        .recordAttempt({
          channel: "EMAIL",
          eventId: row.eventId,
          eventType: row.type,
          notificationId: row._id,
          attempt,
          outcome,
          error,
        })
        .catch(() => undefined);
    };
    let lookup: EmailLookup;
    try {
      lookup = await this.emails.findEmail(row.recipientUserId);
    } catch (error) {
      return this.retryOrFail(row, attempt, error instanceof Error ? error.message : String(error), finish);
    }
    if ("skip" in lookup)
      return finish(
        { deliveryStatus: "SKIPPED", lastError: lookup.skip, nextAttemptAt: null },
        "SKIPPED",
        lookup.skip,
      );
    try {
      await this.sender.send({
        to: lookup.email,
        subject: `[Khẩn] ${row.title}`,
        text: `${row.message}\n\nĐây là thông báo khẩn từ Badminton System. Vui lòng mở ứng dụng để xem chi tiết.`,
      });
      return finish(
        { deliveryStatus: "SENT", deliveredAt: new Date(), lastError: null, nextAttemptAt: null },
        "SENT",
        null,
      );
    } catch (error) {
      return this.retryOrFail(row, attempt, error instanceof Error ? error.message : String(error), finish);
    }
  }

  private retryOrFail(
    _row: NotificationDoc,
    attempt: number,
    error: string,
    finish: (set: Partial<NotificationDoc>, outcome: "FAILED" | "RETRY", error: string) => Promise<void>,
  ) {
    if (attempt >= this.config.email.maxAttempts)
      return finish({ deliveryStatus: "FAILED", lastError: error, nextAttemptAt: null }, "FAILED", error);
    const delay = Math.min(1000 * 2 ** attempt, 15 * 60_000);
    return finish({ lastError: error, nextAttemptAt: new Date(Date.now() + delay) }, "RETRY", error);
  }

  async onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }
}
