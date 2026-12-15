import {
  Inject,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { vietnamDate } from "../../common/domain/calendar";
import { dueSubscriptionReminderDays } from "../../common/domain/subscription";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { OutboxService } from "../../infrastructure/outbox/outbox.service";

const DEFAULT_LIFECYCLE_POLL_MS = 300_000;

@Injectable()
export class SubscriptionLifecycleWorker
  implements OnModuleInit, OnModuleDestroy
{
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  onModuleInit() {
    const intervalMs = Math.max(
      10_000,
      Number(
        process.env.SUBSCRIPTION_LIFECYCLE_POLL_MS || DEFAULT_LIFECYCLE_POLL_MS,
      ),
    );
    this.timer = setInterval(
      () =>
        void this.runCycle().catch((err) =>
          this.telemetry.logger.error(
            { err },
            "subscription.lifecycle.cycle_failed",
          ),
        ),
      intervalMs,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
  }

  async runCycle(): Promise<{
    expiredInvoices: number;
    markedPastDue: number;
    suspendedCenters: number;
    remindersEnqueued: number;
  }> {
    if (this.running) {
      return {
        expiredInvoices: 0,
        markedPastDue: 0,
        suspendedCenters: 0,
        remindersEnqueued: 0,
      };
    }
    this.running = true;

    try {
      const now = this.clock.now();

      const expiredResult = await this.prisma.subscriptionInvoice.updateMany({
        where: { status: "PENDING", expiresAt: { lte: now } },
        data: { status: "EXPIRED" },
      });

      const pastDueResult = await this.prisma.centerSubscription.updateMany({
        where: {
          status: { in: ["TRIAL", "ACTIVE"] },
          endsAt: { lte: now },
          graceEndsAt: { gt: now },
        },
        data: { status: "PAST_DUE" },
      });

      const toSuspend = await this.prisma.centerSubscription.findMany({
        where: {
          status: { in: ["TRIAL", "ACTIVE", "PAST_DUE"] },
          graceEndsAt: { lte: now },
        },
        include: {
          center: {
            select: { id: true, name: true, managerId: true, isActive: true },
          },
        },
        take: 200,
      });

      let suspendedCenters = 0;
      for (const sub of toSuspend) {
        const suspended = await this.prisma.$transaction(async (tx) => {
          const res = await tx.centerSubscription.updateMany({
            where: {
              id: sub.id,
              status: { in: ["TRIAL", "ACTIVE", "PAST_DUE"] },
              graceEndsAt: { lte: now },
            },
            data: { status: "SUSPENDED", autoHiddenAt: now },
          });
          if (res.count !== 1) return false;

          if (sub.center.isActive) {
            await tx.center.update({
              where: { id: sub.centerId },
              data: { isActive: false },
            });
            await this.outbox.recordCenterAssigned(tx, {
              centerId: sub.centerId,
              centerName: sub.center.name,
              managerId: sub.center.managerId,
              isActive: false,
            });
          }

          await tx.bookingAuditLog.create({
            data: {
              centerId: sub.centerId,
              action: "SUBSCRIPTION_AUTO_SUSPENDED",
              actorUserId: "system",
              actorRole: "system",
              reason: "Hết thời gian ân hạn gói dịch vụ SaaS",
              metadata: {
                subscriptionId: sub.id,
                endsAt: sub.endsAt.toISOString(),
                graceEndsAt: sub.graceEndsAt.toISOString(),
              },
            },
          });
          return true;
        });
        if (suspended) suspendedCenters += 1;
      }

      const reminderHorizon = new Date(now.getTime() + 7 * 86_400_000);
      const expiring = await this.prisma.centerSubscription.findMany({
        where: {
          status: { in: ["TRIAL", "ACTIVE"] },
          endsAt: { gt: now, lte: reminderHorizon },
        },
        include: {
          center: { select: { id: true, managerId: true } },
        },
        take: 200,
      });

      let remindersEnqueued = 0;
      for (const sub of expiring) {
        const daysRemaining = dueSubscriptionReminderDays(sub.endsAt, now);
        if (!daysRemaining) continue;

        const recorded = await this.prisma.$transaction(async (tx) => {
          const inserted = await tx.subscriptionReminder.createMany({
            data: [
              {
                subscriptionId: sub.id,
                cycleEndsAt: sub.endsAt,
                daysRemaining,
              },
            ],
            skipDuplicates: true,
          });
          if (inserted.count !== 1) return false;

          await this.outbox.recordContractExpiryReminder(tx, {
            contractId: sub.id,
            centerId: sub.centerId,
            managerId: sub.center.managerId,
            daysRemaining,
            endDate: vietnamDate(sub.endsAt),
          });
          return true;
        });
        if (recorded) remindersEnqueued += 1;
      }

      return {
        expiredInvoices: expiredResult.count,
        markedPastDue: pastDueResult.count,
        suspendedCenters,
        remindersEnqueued,
      };
    } finally {
      this.running = false;
    }
  }
}
