import type { Actor } from "@badminton/auth-contracts";
import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { assertCenterManager } from "../../common/auth/center-access";
import {
  attemptExpiresAt,
  AttemptStatus,
  bookingStartsAt,
  decidePayment,
  eventHash,
  PAYMENT_CURRENCY,
  paymentAttemptTtlSeconds,
  paymentBookingLock,
  payosDescription,
  payosToVerifiedEvent,
  VerifiedPaymentEvent,
} from "../../common/domain/payment";
import { slotTime } from "../../common/domain/calendar";
import { decryptCenterSecret } from "../../common/domain/center-payment";
import { fingerprint } from "../../common/domain/selections";
import { idempotencyKey } from "../../common/http/idempotency-key";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import {
  QuoteSelection,
  Tx,
} from "../../infrastructure/database/booking-records";
import { ReconcilePaymentDto } from "./dto/reconcile-payment.dto";
import { BookingTransactions } from "../../infrastructure/database/booking-transactions.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { OutboxService } from "../../infrastructure/outbox/outbox.service";
import {
  PAYMENT_PROVIDER,
  PayosConfig,
  PaymentOrderCodeTaken,
  PaymentProvider,
  PaymentProviderUnavailable,
} from "./payment-provider";

type RawCenterPaymentConfig = {
  mode: string;
  payosClientId: string | null;
  payosApiKeyEnc: string | null;
  payosChecksumKeyEnc: string | null;
};

function centerPayosConfig(
  raw: RawCenterPaymentConfig | null | undefined,
): PayosConfig | null {
  if (
    !raw ||
    raw.mode !== "PAYOS_AUTO" ||
    !raw.payosClientId ||
    !raw.payosApiKeyEnc ||
    !raw.payosChecksumKeyEnc
  ) {
    return null;
  }
  return {
    clientId: raw.payosClientId,
    apiKey: decryptCenterSecret(raw.payosApiKeyEnc),
    checksumKey: decryptCenterSecret(raw.payosChecksumKeyEnc),
    returnUrl:
      process.env.PAYOS_RETURN_URL?.trim() ||
      "https://datsan247.vn/payments/return",
    cancelUrl:
      process.env.PAYOS_CANCEL_URL?.trim() ||
      "https://datsan247.vn/payments/cancel",
  };
}

type AttemptRow = {
  id: string;
  bookingId: string;
  userId: string;
  amount: number;
  status: AttemptStatus;
  providerOrderCode: bigint;
  checkoutUrl: string | null;
  expiresAt: Date;
  idempotencyKey: string | null;
  fingerprint: string;
};

export type ApplyResult = {
  status: ReturnType<PaymentsService["statusView"]>;
  duplicate: boolean;
  conflict: boolean;
};

/** Fresh order codes tried when PayOS says a code is already used. */
const ORDER_CODE_ATTEMPTS = 3;

/**
 * PayOS orderCode, unique per PayOS channel rather than per database:
 * epochSeconds * 1000 + (sequence % 1000). A plain sequence restarts at the
 * same value in every new database, so stacks sharing one channel (local,
 * CI, staging) collided with PayOS code 231. ~1.8e12, a safe integer, and
 * "DATSAN <code>" stays within PayOS's 25-character description limit.
 */
async function nextOrderCode(client: {
  $queryRaw: PrismaService["$queryRaw"];
}): Promise<bigint> {
  const [{ next }] = await client.$queryRaw<{ next: bigint }[]>`
    SELECT (floor(extract(epoch FROM clock_timestamp()))::bigint * 1000
      + nextval('"PaymentAttempt_orderCode_seq"') % 1000) AS next`;
  return next;
}

@Injectable()
export class PaymentsService {
  private readonly ttlSeconds = paymentAttemptTtlSeconds();

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingTransactions)
    private readonly transactions: BookingTransactions,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(PAYMENT_PROVIDER) private readonly provider: PaymentProvider,
  ) {}

  /** PENDING past expiresAt is reported as EXPIRED before the worker runs. */
  effectiveStatus(attempt: { status: AttemptStatus; expiresAt: Date }) {
    return attempt.status === "PENDING" && attempt.expiresAt <= this.clock.now()
      ? "EXPIRED"
      : attempt.status;
  }

  statusView(attempt: AttemptRow) {
    return {
      paymentAttemptId: attempt.id,
      bookingId: attempt.bookingId,
      amount: attempt.amount,
      currency: PAYMENT_CURRENCY,
      status: this.effectiveStatus(attempt),
      expiresAt: attempt.expiresAt.toISOString(),
    };
  }

  private checkoutView(attempt: AttemptRow) {
    return {
      paymentAttemptId: attempt.id,
      bookingId: attempt.bookingId,
      checkoutUrl: attempt.checkoutUrl!,
      amount: attempt.amount,
      currency: PAYMENT_CURRENCY,
      status: "PENDING" as const,
      expiresAt: attempt.expiresAt.toISOString(),
    };
  }

  private reusable(attempt: AttemptRow) {
    return (
      attempt.status === "PENDING" &&
      attempt.checkoutUrl !== null &&
      attempt.expiresAt > this.clock.now()
    );
  }

  private async expirePending(tx: Tx, bookingId: string) {
    await tx.paymentAttempt.updateMany({
      where: {
        bookingId,
        status: "PENDING",
        expiresAt: { lte: this.clock.now() },
      },
      data: { status: "EXPIRED" },
    });
  }

  async checkout(actor: Actor, bookingId: string, key?: string) {
    const idem = idempotencyKey(key);
    const hash = fingerprint({ bookingId });
    const prepared = await this.transactions.run(
      "payment_checkout",
      async (tx) => {
        await this.transactions.lock(tx, paymentBookingLock(bookingId));
        const replay = await tx.paymentAttempt.findUnique({
          where: {
            userId_idempotencyKey: {
              userId: actor.userId,
              idempotencyKey: idem,
            },
          },
          include: {
            booking: {
              include: {
                reservation: {
                  include: { center: { include: { paymentConfig: true } } },
                },
              },
            },
          },
        });
        if (replay) {
          if (replay.fingerprint !== hash)
            throw new ConflictException(
              "Idempotency-Key đã được dùng cho nội dung khác",
            );
          if (this.reusable(replay))
            return {
              attempt: replay,
              created: false,
              payosConfig: centerPayosConfig(
                replay.booking?.reservation?.center?.paymentConfig,
              ),
            };
          throw new ConflictException(
            replay.status === "SUCCEEDED"
              ? "Booking đã được thanh toán"
              : "Phiên thanh toán này đã kết thúc, vui lòng tạo phiên mới",
          );
        }
        const booking = await tx.booking.findUnique({
          where: { id: bookingId },
          include: {
            reservation: {
              include: { center: { include: { paymentConfig: true } } },
            },
          },
        });
        if (!booking) throw new NotFoundException("Không tìm thấy booking");
        if (booking.ownerUserId !== actor.userId)
          throw new ForbiddenException("Chỉ chủ booking được thanh toán");
        if (booking.status !== "CONFIRMED")
          throw new ConflictException("Booking không ở trạng thái đã xác nhận");
        if (booking.paymentStatus === "PAID")
          throw new ConflictException("Booking đã được thanh toán");
        const payosConfig = centerPayosConfig(
          booking.reservation?.center?.paymentConfig,
        );
        if (!payosConfig && !this.provider.isConfigured())
          throw new ServiceUnavailableException(
            "Cổng thanh toán chưa được cấu hình, vui lòng thử lại sau",
          );
        const startsAt = bookingStartsAt(
          booking.reservation.date,
          booking.reservation.selections,
        );
        const now = this.clock.now();
        if (!startsAt || startsAt <= now)
          throw new ConflictException(
            "Booking đã bắt đầu, không thể thanh toán trực tuyến",
          );
        await this.expirePending(tx, bookingId);
        const open = await tx.paymentAttempt.findFirst({
          where: { bookingId, status: "PENDING" },
        });
        if (open) {
          if (open.userId === actor.userId && this.reusable(open))
            return { attempt: open, created: false, payosConfig };
          throw new ConflictException(
            "Booking đang có một phiên thanh toán khác, vui lòng thử lại sau",
          );
        }
        const amount = booking.reservation.totalPrice;
        if (!Number.isSafeInteger(amount) || amount <= 0)
          throw new ConflictException(
            "Booking không có số tiền cần thanh toán",
          );
        const attempt = await tx.paymentAttempt.create({
          data: {
            bookingId,
            userId: actor.userId,
            amount,
            currency: PAYMENT_CURRENCY,
            providerOrderCode: await nextOrderCode(tx),
            expiresAt: attemptExpiresAt(now, this.ttlSeconds, startsAt),
            idempotencyKey: idem,
            fingerprint: hash,
          },
        });
        return { attempt, created: true, payosConfig };
      },
    );
    if (!prepared.created) return this.checkoutView(prepared.attempt);

    // Provider call happens outside the DB transaction (SYSTEM_CONTRACTS §Payment).
    let attempt = prepared.attempt;
    let orderCode = Number(attempt.providerOrderCode);
    try {
      let link: Awaited<ReturnType<PaymentProvider["createPaymentLink"]>>;
      for (let tries = 1; ; tries += 1) {
        try {
          const linkInput = {
            orderCode,
            amount: attempt.amount,
            description: payosDescription(orderCode),
            expiresAt: attempt.expiresAt,
          };
          link =
            prepared.payosConfig && this.provider.createPaymentLinkForConfig
              ? await this.provider.createPaymentLinkForConfig(
                  linkInput,
                  prepared.payosConfig,
                )
              : await this.provider.createPaymentLink(linkInput);
          break;
        } catch (error) {
          if (
            !(error instanceof PaymentOrderCodeTaken) ||
            tries >= ORDER_CODE_ATTEMPTS
          )
            throw error;
          // The channel already has this code (another stack/database used
          // it). Move this attempt to a fresh code; no link exists for it yet.
          this.telemetry.logger.warn(
            { paymentAttemptId: attempt.id, orderCode },
            "payment.checkout.order_code_taken",
          );
          attempt = await this.prisma.paymentAttempt.update({
            where: { id: attempt.id },
            data: { providerOrderCode: await nextOrderCode(this.prisma) },
          });
          orderCode = Number(attempt.providerOrderCode);
        }
      }
      const saved = await this.prisma.paymentAttempt.update({
        where: { id: attempt.id },
        data: {
          checkoutUrl: link.checkoutUrl,
          providerPaymentLinkId: link.paymentLinkId,
        },
      });
      this.telemetry.logger.info(
        { paymentAttemptId: saved.id, orderCode },
        "payment.checkout.created",
      );
      return this.checkoutView(saved);
    } catch (error) {
      // Keep the row (a late webhook can still find it) but free the key.
      await this.prisma.paymentAttempt.updateMany({
        where: { id: attempt.id, status: "PENDING", checkoutUrl: null },
        data: { status: "FAILED", idempotencyKey: null },
      });
      this.telemetry.logger.warn(
        { paymentAttemptId: attempt.id, err: error },
        "payment.checkout.provider_failed",
      );
      if (error instanceof PaymentProviderUnavailable)
        throw new ServiceUnavailableException(
          "Không kết nối được cổng thanh toán, vui lòng thử lại",
        );
      throw error;
    }
  }

  async get(actor: Actor, id: string) {
    const attempt = await this.prisma.paymentAttempt.findUnique({
      where: { id },
      include: {
        booking: { include: { reservation: { include: { center: true } } } },
      },
    });
    const notFound = () =>
      new NotFoundException("Không tìm thấy phiên thanh toán");
    if (!attempt) throw notFound();
    const own =
      attempt.userId === actor.userId ||
      attempt.booking.ownerUserId === actor.userId;
    if (!own) {
      // Anyone else who may not see it gets the same 404 as a missing id, so
      // the existence of an attempt is not revealed.
      try {
        assertCenterManager(actor, attempt.booking.reservation.center);
      } catch (error) {
        if (error instanceof ForbiddenException) throw notFound();
        throw error;
      }
      return this.statusView(attempt);
    }
    // Order summary for the payer/owner's result page; managers already have
    // their own booking screens and do not get it here.
    const res = attempt.booking.reservation;
    const selections = res.selections as unknown as {
      courtName: string;
      slots: number[];
    }[];
    return {
      ...this.statusView(attempt),
      booking: {
        id: attempt.booking.id,
        centerName: res.center.name,
        date: res.date,
        courts: selections.map((selection) => ({
          name: selection.courtName,
          slots: [...selection.slots].sort((a, b) => a - b),
        })),
        amount: res.totalPrice,
      },
    };
  }

  /** Raw PayOS webhook: verify signature (per-center config if configured), map, then apply. */
  async handlePayosWebhook(body: unknown) {
    const rawOrderCode = (body as { data?: { orderCode?: unknown } } | null)
      ?.data?.orderCode;
    const preAttempt =
      typeof rawOrderCode === "number" && Number.isSafeInteger(rawOrderCode)
        ? await this.prisma.paymentAttempt.findUnique({
            where: { providerOrderCode: BigInt(rawOrderCode) },
            include: {
              booking: {
                include: {
                  reservation: {
                    include: { center: { include: { paymentConfig: true } } },
                  },
                },
              },
            },
          })
        : null;
    const centerCfg = centerPayosConfig(
      preAttempt?.booking?.reservation?.center?.paymentConfig,
    );
    const data =
      centerCfg && this.provider.verifyWebhookForConfig
        ? await this.provider.verifyWebhookForConfig(body, centerCfg)
        : await this.provider.verifyWebhook(body);
    const attempt =
      preAttempt && Number(preAttempt.providerOrderCode) === data.orderCode
        ? preAttempt
        : Number.isSafeInteger(data.orderCode)
          ? await this.prisma.paymentAttempt.findUnique({
              where: { providerOrderCode: BigInt(data.orderCode) },
              select: { id: true },
            })
          : null;
    if (!attempt) {
      // Signed but unknown order (e.g. PayOS confirm-webhook test payload).
      this.telemetry.logger.warn(
        { orderCode: data.orderCode },
        "payment.webhook.unknown_order",
      );
      return { received: true, ignored: true };
    }
    const event = payosToVerifiedEvent(data, attempt.id, this.clock.now());
    const result = await this.apply(event, this.provider.name);
    if (result.conflict)
      // Same provider event id, different content than the stored one: keep
      // the first outcome but leave a trace for reconciliation.
      this.telemetry.logger.warn(
        {
          paymentAttemptId: attempt.id,
          providerEventId: event.providerEventId,
          result: event.result,
        },
        "payment.webhook.conflict",
      );
    return { received: true, status: result.status.status };
  }

  /**
   * Applies one verified provider event in a single transaction: dedupe by
   * providerEventId, attempt state change, booking payment flag and outbox.
   */
  async apply(
    event: VerifiedPaymentEvent,
    provider: string,
  ): Promise<ApplyResult> {
    const hash = eventHash(event);
    const initial = await this.prisma.paymentAttempt.findUnique({
      where: { id: event.paymentAttemptId },
      select: { bookingId: true },
    });
    if (!initial)
      throw new NotFoundException("Không tìm thấy phiên thanh toán");
    return this.transactions.run("payment_apply", async (tx) => {
      await this.transactions.lock(tx, paymentBookingLock(initial.bookingId));
      const seen = await tx.paymentProviderEvent.findUnique({
        where: { providerEventId: event.providerEventId },
      });
      const attempt = await tx.paymentAttempt.findUniqueOrThrow({
        where: { id: event.paymentAttemptId },
        include: { booking: true },
      });
      if (seen) {
        const current = await tx.paymentAttempt.findUniqueOrThrow({
          where: { id: seen.attemptId },
        });
        return {
          status: this.statusView(current),
          duplicate: true,
          conflict: seen.payloadHash !== hash,
        };
      }
      if (String(attempt.providerOrderCode) !== event.providerOrderCode)
        throw new ConflictException(
          "providerOrderCode không khớp phiên thanh toán",
        );
      const now = this.clock.now();
      const decision = decidePayment({
        attemptStatus: attempt.status,
        attemptAmount: attempt.amount,
        attemptExpiresAt: attempt.expiresAt,
        bookingStatus: attempt.booking.status,
        bookingPaid: attempt.booking.paymentStatus === "PAID",
        result: event.result,
        amount: event.amount,
        currency: event.currency,
        now,
      });
      await tx.paymentProviderEvent.create({
        data: {
          providerEventId: event.providerEventId,
          provider,
          attemptId: attempt.id,
          payloadHash: hash,
          result: event.result,
          amount: event.amount,
          currency: event.currency,
          occurredAt: new Date(event.occurredAt),
          outcome: decision.outcome,
        },
      });
      let updated: AttemptRow = attempt;
      if (decision.next && decision.next !== attempt.status)
        updated = await tx.paymentAttempt.update({
          where: { id: attempt.id },
          data: {
            status: decision.next,
            ...(decision.next === "SUCCEEDED" ||
            decision.next === "FAILED" ||
            decision.next === "REQUIRES_RECONCILIATION"
              ? { settledAt: now }
              : {}),
          },
        });
      if (decision.markBookingPaid) {
        const paid = await tx.booking.updateMany({
          where: {
            id: attempt.bookingId,
            status: "CONFIRMED",
            paymentStatus: "UNPAID",
          },
          data: { paymentStatus: "PAID", paidAt: now },
        });
        if (paid.count !== 1)
          throw new ConflictException("Booking đã thay đổi, vui lòng thử lại");
        // Only the PENDING → SUCCEEDED transition that marked the booking paid
        // announces the payment; replays and reconciliation never reach here.
        if (attempt.status === "PENDING" && updated.status === "SUCCEEDED")
          await this.outbox.recordPaymentSucceeded(tx, {
            paymentAttemptId: attempt.id,
            bookingId: attempt.bookingId,
            userId: attempt.userId,
            amount: attempt.amount,
            currency: PAYMENT_CURRENCY,
            paidAt: now.toISOString(),
          });
      }
      if (decision.reconcile)
        await this.outbox.recordPaymentReconciliation(tx, {
          paymentAttemptId: attempt.id,
          bookingId: attempt.bookingId,
          userId: attempt.userId,
          amount: event.amount,
          reason: decision.reconcile,
        });
      this.telemetry.logger.info(
        {
          paymentAttemptId: attempt.id,
          providerEventId: event.providerEventId,
          outcome: decision.outcome,
        },
        "payment.event.applied",
      );
      return {
        status: this.statusView(updated),
        duplicate: false,
        conflict: false,
      };
    });
  }

  async expireDue() {
    const result = await this.prisma.paymentAttempt.updateMany({
      where: { status: "PENDING", expiresAt: { lte: this.clock.now() } },
      data: { status: "EXPIRED" },
    });
    return result.count;
  }

  async reconcile(
    actor: Actor,
    paymentAttemptId: string,
    data: ReconcilePaymentDto,
  ) {
    const initial = await this.prisma.paymentAttempt.findUnique({
      where: { id: paymentAttemptId },
      include: {
        booking: {
          include: {
            reservation: { include: { center: true } },
          },
        },
      },
    });
    if (!initial)
      throw new NotFoundException("Không tìm thấy phiên thanh toán");
    assertCenterManager(actor, initial.booking.reservation.center);

    return this.transactions.run("payment_reconcile", async (tx) => {
      await this.transactions.lock(tx, initial.booking.reservation.centerId);
      await this.transactions.lock(tx, paymentBookingLock(initial.bookingId));

      const attempt = await tx.paymentAttempt.findUniqueOrThrow({
        where: { id: paymentAttemptId },
        include: {
          booking: { include: { reservation: { include: { center: true } } } },
        },
      });
      if (attempt.status !== "REQUIRES_RECONCILIATION") {
        throw new ConflictException(
          "Phiên thanh toán không ở trạng thái chờ đối soát",
        );
      }

      const now = this.clock.now();
      const res = attempt.booking.reservation;
      const step = res.center?.slotGranularity === 30 ? 30 : 60;

      if (data.resolution === "RESTORE_BOOKING") {
        const selections = res.selections as unknown as QuoteSelection[];
        const slotRows = selections.flatMap((sel) =>
          sel.slots.map((slot) => ({
            courtId: sel.courtId,
            reservationId: res.id,
            startsAt: slotTime(res.date, slot),
            endsAt: slotTime(res.date, slot + step),
          })),
        );

        const existingForReservation = await tx.slotAllocation.count({
          where: { reservationId: res.id },
        });
        if (existingForReservation === 0 && slotRows.length > 0) {
          const overlaps = await tx.slotAllocation.count({
            where: {
              OR: slotRows.map((row) => ({
                courtId: row.courtId,
                startsAt: { lt: row.endsAt },
                endsAt: { gt: row.startsAt },
              })),
            },
          });
          const blockOverlaps = await tx.courtBlock.count({
            where: {
              cancelledAt: null,
              OR: slotRows.map((row) => ({
                courtId: row.courtId,
                startsAt: { lt: row.endsAt },
                endsAt: { gt: row.startsAt },
              })),
            },
          });
          if (overlaps > 0 || blockOverlaps > 0) {
            throw new ConflictException(
              "Slot đã được người khác đặt; vui lòng chọn đổi lịch hoặc hoàn tiền trực tiếp",
            );
          }
          await tx.slotAllocation.createMany({ data: slotRows });
        }

        await tx.reservation.update({
          where: { id: res.id },
          data: { status: "CONFIRMED" },
        });
        await tx.booking.update({
          where: { id: attempt.bookingId },
          data: { status: "CONFIRMED", paymentStatus: "PAID", paidAt: now },
        });
      }

      const updatedAttempt = await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: { status: "RECONCILED", settledAt: now },
      });

      await tx.bookingAuditLog.create({
        data: {
          centerId: res.centerId,
          bookingId: attempt.bookingId,
          action: "PAYMENT_RECONCILED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          reason: data.reason.trim(),
          metadata: {
            paymentAttemptId: attempt.id,
            resolution: data.resolution,
            ...(data.refundProofFileId
              ? { refundProofFileId: data.refundProofFileId }
              : {}),
          },
        },
      });

      return {
        ...this.statusView(updatedAttempt),
        resolution: data.resolution,
      };
    });
  }

  async listReconciliations(actor: Actor, centerId?: string) {
    if (actor.role !== "super_admin" && actor.role !== "center_manager") {
      throw new ForbiddenException(
        "Chỉ Quản lý cơ sở hoặc Super Admin được xem danh sách đối soát thanh toán",
      );
    }
    if (centerId) {
      const center = await this.prisma.center.findUnique({
        where: { id: centerId },
        select: { id: true, managerId: true, managerAuthVersion: true },
      });
      if (!center) throw new NotFoundException("Không tìm thấy trung tâm");
      assertCenterManager(actor, center);
    }
    const items = await this.prisma.paymentAttempt.findMany({
      where: {
        status: "REQUIRES_RECONCILIATION",
        booking: {
          reservation: {
            ...(centerId ? { centerId } : {}),
            ...(actor.role === "center_manager"
              ? {
                  center: {
                    managerId: actor.userId,
                    managerAuthVersion: actor.authVersion ?? 0,
                  },
                }
              : {}),
          },
        },
      },
      include: {
        booking: {
          include: {
            reservation: { include: { center: true } },
          },
        },
      },
      orderBy: [{ settledAt: "desc" }, { createdAt: "desc" }],
      take: 100,
    });
    return {
      items: items.map((attempt) => ({
        ...this.statusView(attempt),
        settledAt: attempt.settledAt?.toISOString() ?? null,
        centerId: attempt.booking.reservation.centerId,
        centerName: attempt.booking.reservation.center.name,
        bookingDate: attempt.booking.reservation.date,
        customerName: attempt.booking.ownerUserName,
        selections: attempt.booking.reservation.selections,
      })),
    };
  }
}
