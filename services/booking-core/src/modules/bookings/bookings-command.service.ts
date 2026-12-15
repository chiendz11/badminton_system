import type { Actor } from "@badminton/auth-contracts";
import { discountedQuote } from "@badminton/booking-contracts";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../../../generated/client";
import {
  assertCenterManager,
  assertCenterStaffOrManager,
} from "../../common/auth/center-access";
import { quoteSlots } from "../../common/domain/booking-quote";
import { slotTime } from "../../common/domain/calendar";
import { buildVietQrUrl } from "../../common/domain/center-payment";
import {
  canonicalSelections,
  fingerprint,
} from "../../common/domain/selections";
import { idempotencyKey } from "../../common/http/idempotency-key";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import { QuoteSelection } from "../../infrastructure/database/booking-records";
import { BookingTransactions } from "../../infrastructure/database/booking-transactions.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { OutboxService } from "../../infrastructure/outbox/outbox.service";
import { SlotAllocationService } from "../availability/slot-allocation.service";
import { CentersService } from "../centers/centers.service";
import { bookingView } from "./booking.mapper";
import {
  CheckInBookingDto,
  CounterBookingDto,
  ManualPaymentProofDto,
  ReasonRequiredDto,
  RescheduleBookingDto,
} from "./dto/booking-ops.dto";

const PHONE_BOOKING_TTL_MS = 15 * 60_000;

@Injectable()
export class BookingsCommandService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingTransactions)
    private readonly transactions: BookingTransactions,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(CentersService) private readonly centers: CentersService,
    @Inject(SlotAllocationService)
    private readonly allocations: SlotAllocationService,
  ) {}
  async confirm(actor: Actor, id: string) {
    const initial = await this.prisma.reservation.findUnique({ where: { id } });
    if (!initial || initial.userId !== actor.userId)
      throw new NotFoundException("Không tìm thấy giữ chỗ");
    const result = await this.transactions.run("confirm", async (tx) => {
      await this.transactions.lock(tx, initial.centerId);
      const reservation = await tx.reservation.findUniqueOrThrow({
        where: { id },
      });
      if (reservation.status === "CONFIRMED") {
        const booking = await tx.booking.findUniqueOrThrow({
          where: { reservationId: id },
          include: { reservation: { include: { center: true } } },
        });
        return { booking, created: false, expired: false };
      }
      if (
        reservation.status === "HELD" &&
        reservation.expiresAt <= this.clock.now()
      ) {
        await this.transactions.releaseExpired(tx, reservation.centerId);
        return { expired: true, created: false, booking: null };
      }
      if (reservation.status === "EXPIRED")
        return { expired: true, created: false, booking: null };
      if (reservation.status !== "HELD")
        throw new ConflictException("Giữ chỗ đã bị hủy");
      await tx.reservation.update({
        where: { id },
        data: { status: "CONFIRMED" },
      });
      const booking = await tx.booking.create({
        data: {
          reservationId: id,
          ownerUserId: reservation.userId,
          ownerUserName: reservation.userName,
        },
        include: { reservation: { include: { center: true } } },
      });
      await this.outbox.record(
        tx,
        booking,
        reservation,
        "booking.confirmed.v1",
      );
      return { booking, created: true, expired: false };
    });
    if (result.expired)
      throw new GoneException("Giữ chỗ đã hết hạn, vui lòng chọn lại");
    if (result.created)
      this.telemetry.event("confirmed", {
        bookingId: result.booking!.id,
        reservationId: id,
        actorId: actor.userId,
      });
    return bookingView(result.booking!);
  }
  async hide(actor: Actor, id: string) {
    return this.transactions.run("hide", async (tx) => {
      const row = await tx.booking.findUnique({
        where: { id },
        include: { reservation: { include: { center: true } } },
      });
      if (!row) throw new NotFoundException("Không tìm thấy booking");
      await this.transactions.lock(tx, row.reservation.centerId);
      const current = await tx.booking.findUniqueOrThrow({
        where: { id },
        include: { reservation: { include: { center: true } } },
      });
      if (current.ownerUserId !== actor.userId)
        throw new ForbiddenException("Chỉ chủ booking được ẩn lịch sử");
      if (
        current.status === "CONFIRMED" &&
        (current.reservation.selections as unknown as QuoteSelection[]).some(
          (s) =>
            s.slots.some(
              (minute) =>
                slotTime(
                  current.reservation.date,
                  minute +
                    (current.reservation.center.slotGranularity === 30
                      ? 30
                      : 60),
                ) > this.clock.now(),
            ),
        )
      )
        throw new ConflictException(
          "Hãy hủy booking tương lai trước khi xóa khỏi lịch sử",
        );
      return bookingView(
        await tx.booking.update({
          where: { id },
          data: { hiddenAt: this.clock.now() },
          include: { reservation: { include: { center: true } } },
        }),
      );
    });
  }
  async cancel(_actor: Actor, _id: string) {
    throw new ForbiddenException(
      "Booking đã xác nhận không thể tự hủy. Bạn vui lòng sử dụng tính năng Chợ Pass sân hoặc liên hệ quản lý trung tâm.",
    );
  }

  async counterBooking(actor: Actor, data: CounterBookingDto, key?: string) {
    const idem = idempotencyKey(key);
    const counterIdemKey = `counter:${idem}`;
    const details = canonicalSelections(data.selections, 30);
    const hash = fingerprint({
      centerId: data.centerId,
      channel: data.channel,
      date: data.date,
      selections: details,
      customerName: data.customerName.trim(),
      customerPhone: data.customerPhone.trim(),
      payNow: Boolean(data.payNow),
      trustedCustomerPayLater: Boolean(data.trustedCustomerPayLater),
    });

    return this.transactions.run("counter_booking", async (tx) => {
      await this.transactions.lock(tx, `counter:${actor.userId}:${idem}`);
      await this.transactions.lock(tx, data.centerId);
      const center = await this.centers.getInTransaction(tx, data.centerId);
      assertCenterStaffOrManager(actor, center);
      await this.transactions.releaseExpired(tx, data.centerId);

      if (data.channel === "PHONE_BOOKING" && data.trustedCustomerPayLater) {
        assertCenterManager(actor, center);
      }

      const guestUserId = `guest:${data.customerPhone.trim()}`;
      const existing = await tx.reservation.findUnique({
        where: {
          userId_idempotencyKey: {
            userId: guestUserId,
            idempotencyKey: counterIdemKey,
          },
        },
        include: { booking: { include: { reservation: { include: { center: true } } } } },
      });
      if (existing) {
        if (existing.fingerprint !== hash) {
          throw new ConflictException(
            "Idempotency-Key đã được dùng cho đơn quầy khác",
          );
        }
        if (existing.booking) {
          return {
            booking: bookingView(existing.booking),
            channel: existing.booking.channel,
          };
        }
        return {
          reservationId: existing.id,
          status: existing.status,
          channel: "PHONE_BOOKING" as const,
          expiresAt: existing.expiresAt.toISOString(),
          totalPrice: existing.totalPrice,
          transferContent: `DATSAN ${existing.id.slice(0, 8).toUpperCase()}`,
          vietQrUrl: null,
        };
      }

      const now = this.clock.now();
      const selections = quoteSlots(center, now, data.date, details);
      const pricing = discountedQuote(
        selections.reduce((sum, s) => sum + s.price, 0),
        selections.length,
        0,
      );

      if (data.channel === "WALK_IN") {
        const reservation = await tx.reservation.create({
          data: {
            centerId: data.centerId,
            userId: guestUserId,
            userName: data.customerName.trim(),
            date: data.date,
            status: "CONFIRMED",
            expiresAt: now,
            idempotencyKey: counterIdemKey,
            fingerprint: hash,
            selections: selections as unknown as Prisma.InputJsonValue,
            ...pricing,
          },
        });
        await this.allocations.allocate(
          tx,
          reservation,
          selections,
          center.slotGranularity,
        );
        const paidNow = Boolean(data.payNow);
        const booking = await tx.booking.create({
          data: {
            reservationId: reservation.id,
            status: "CHECKED_IN",
            type: "DAILY",
            channel: "WALK_IN",
            ownerUserId: guestUserId,
            ownerUserName: data.customerName.trim(),
            guestPhone: data.customerPhone.trim(),
            checkedInAt: now,
            checkedInBy: actor.userId,
            paymentStatus: paidNow ? "PAID" : "UNPAID",
            paidAt: paidNow ? now : null,
            ...(paidNow
              ? { paymentApprovedBy: actor.userId, paymentApprovedAt: now }
              : {}),
          },
          include: { reservation: { include: { center: true } } },
        });
        await tx.bookingAuditLog.create({
          data: {
            centerId: data.centerId,
            bookingId: booking.id,
            action: "WALK_IN_CREATED",
            actorUserId: actor.userId,
            actorRole: actor.role,
            metadata: {
              guestPhone: data.customerPhone.trim(),
              payNow: paidNow,
            },
          },
        });
        return { booking: bookingView(booking), channel: "WALK_IN" as const };
      }

      // PHONE_BOOKING
      if (data.trustedCustomerPayLater) {
        const reservation = await tx.reservation.create({
          data: {
            centerId: data.centerId,
            userId: guestUserId,
            userName: data.customerName.trim(),
            date: data.date,
            status: "CONFIRMED",
            expiresAt: now,
            idempotencyKey: counterIdemKey,
            fingerprint: hash,
            selections: selections as unknown as Prisma.InputJsonValue,
            ...pricing,
          },
        });
        await this.allocations.allocate(
          tx,
          reservation,
          selections,
          center.slotGranularity,
        );
        const booking = await tx.booking.create({
          data: {
            reservationId: reservation.id,
            status: "CONFIRMED",
            type: "DAILY",
            channel: "PHONE_BOOKING",
            ownerUserId: guestUserId,
            ownerUserName: data.customerName.trim(),
            guestPhone: data.customerPhone.trim(),
            paymentStatus: "UNPAID",
          },
          include: { reservation: { include: { center: true } } },
        });
        await tx.bookingAuditLog.create({
          data: {
            centerId: data.centerId,
            bookingId: booking.id,
            action: "PHONE_BOOKING_TRUSTED_CREATED",
            actorUserId: actor.userId,
            actorRole: actor.role,
            metadata: { guestPhone: data.customerPhone.trim() },
          },
        });
        return {
          booking: bookingView(booking),
          channel: "PHONE_BOOKING" as const,
        };
      }

      const reservation = await tx.reservation.create({
        data: {
          centerId: data.centerId,
          userId: guestUserId,
          userName: data.customerName.trim(),
          date: data.date,
          status: "HELD",
          expiresAt: new Date(now.getTime() + PHONE_BOOKING_TTL_MS),
          idempotencyKey: counterIdemKey,
          fingerprint: hash,
          selections: selections as unknown as Prisma.InputJsonValue,
          ...pricing,
        },
      });
      await this.allocations.allocate(
        tx,
        reservation,
        selections,
        center.slotGranularity,
      );
      const transferContent = `DATSAN ${reservation.id.slice(0, 8).toUpperCase()}`;
      const payCfg = await tx.centerPaymentConfig.findUnique({
        where: { centerId: data.centerId },
      });
      const vietQrUrl = payCfg
        ? buildVietQrUrl({
            bankBin: payCfg.bankBin,
            bankAccountNo: payCfg.bankAccountNo,
            bankAccountName: payCfg.bankAccountName,
            amount: reservation.totalPrice,
            transferContent,
          })
        : null;

      await tx.bookingAuditLog.create({
        data: {
          centerId: data.centerId,
          action: "PHONE_BOOKING_HELD",
          actorUserId: actor.userId,
          actorRole: actor.role,
          metadata: {
            reservationId: reservation.id,
            guestPhone: data.customerPhone.trim(),
          },
        },
      });

      return {
        reservationId: reservation.id,
        status: "HELD" as const,
        channel: "PHONE_BOOKING" as const,
        expiresAt: reservation.expiresAt.toISOString(),
        totalPrice: reservation.totalPrice,
        transferContent,
        vietQrUrl,
      };
    });
  }

  async submitManualPaymentProof(
    actor: Actor,
    bookingId: string,
    data: ManualPaymentProofDto,
  ) {
    const initial = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { reservation: { include: { center: true } } },
    });
    if (!initial) throw new NotFoundException("Không tìm thấy booking");
    if (initial.ownerUserId !== actor.userId) {
      assertCenterStaffOrManager(actor, initial.reservation.center);
    }

    return this.transactions.run("manual_payment_proof", async (tx) => {
      await this.transactions.lock(tx, initial.reservation.centerId);
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { reservation: { include: { center: true } } },
      });
      if (booking.paymentStatus === "PAID") {
        throw new ConflictException("Booking đã được thanh toán");
      }
      if (booking.status !== "CONFIRMED") {
        throw new ConflictException(
          "Booking không ở trạng thái chờ thanh toán",
        );
      }
      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: "WAITING_APPROVAL",
          billImageFileId: data.billImageFileId.trim(),
        },
        include: { reservation: { include: { center: true } } },
      });
      await tx.bookingAuditLog.create({
        data: {
          centerId: booking.reservation.centerId,
          bookingId,
          action: "MANUAL_PAYMENT_SUBMITTED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          metadata: { billImageFileId: data.billImageFileId.trim() },
        },
      });
      return bookingView(updated);
    });
  }

  async approveManualPayment(actor: Actor, bookingId: string) {
    const initial = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { reservation: { include: { center: true } } },
    });
    if (!initial) throw new NotFoundException("Không tìm thấy booking");
    assertCenterStaffOrManager(actor, initial.reservation.center);

    return this.transactions.run("manual_payment_approve", async (tx) => {
      await this.transactions.lock(tx, initial.reservation.centerId);
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { reservation: { include: { center: true } } },
      });
      assertCenterStaffOrManager(actor, booking.reservation.center);
      if (booking.paymentStatus === "PAID") {
        throw new ConflictException("Booking đã được xác nhận thanh toán trước đó");
      }
      if (
        booking.status !== "WAITING_APPROVAL" &&
        booking.status !== "CONFIRMED" &&
        booking.status !== "CHECKED_IN"
      ) {
        throw new ConflictException(
          "Không thể duyệt thanh toán cho booking ở trạng thái hiện tại",
        );
      }
      const now = this.clock.now();
      const nextStatus =
        booking.status === "WAITING_APPROVAL" ? "CONFIRMED" : booking.status;
      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: nextStatus,
          paymentStatus: "PAID",
          paidAt: now,
          paymentApprovedBy: actor.userId,
          paymentApprovedAt: now,
        },
        include: { reservation: { include: { center: true } } },
      });
      await tx.bookingAuditLog.create({
        data: {
          centerId: booking.reservation.centerId,
          bookingId,
          action: "MANUAL_PAYMENT_APPROVED",
          actorUserId: actor.userId,
          actorRole: actor.role,
        },
      });
      if (!booking.ownerUserId.startsWith("guest:")) {
        await this.outbox.recordPaymentSucceeded(tx, {
          paymentAttemptId: booking.id,
          bookingId: booking.id,
          userId: booking.ownerUserId,
          amount: booking.reservation.totalPrice,
          currency: "VND",
          paidAt: now.toISOString(),
        });
      }
      return bookingView(updated);
    });
  }

  async rejectManualPayment(
    actor: Actor,
    bookingId: string,
    data: ReasonRequiredDto,
  ) {
    const initial = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { reservation: { include: { center: true } } },
    });
    if (!initial) throw new NotFoundException("Không tìm thấy booking");
    assertCenterStaffOrManager(actor, initial.reservation.center);

    return this.transactions.run("manual_payment_reject", async (tx) => {
      await this.transactions.lock(tx, initial.reservation.centerId);
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { reservation: { include: { center: true } } },
      });
      assertCenterStaffOrManager(actor, booking.reservation.center);
      if (booking.status !== "WAITING_APPROVAL") {
        throw new ConflictException(
          "Chỉ có thể từ chối bill ở trạng thái chờ duyệt (WAITING_APPROVAL)",
        );
      }
      const now = this.clock.now();
      await tx.slotAllocation.deleteMany({
        where: { reservationId: booking.reservationId },
      });
      await tx.reservation.update({
        where: { id: booking.reservationId },
        data: { status: "CANCELLED" },
      });
      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
          paymentRejectedReason: data.reason.trim(),
        },
        include: { reservation: { include: { center: true } } },
      });
      await tx.bookingAuditLog.create({
        data: {
          centerId: booking.reservation.centerId,
          bookingId,
          action: "MANUAL_PAYMENT_REJECTED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          reason: data.reason.trim(),
        },
      });
      return bookingView(updated);
    });
  }

  async checkIn(actor: Actor, bookingId: string, data: CheckInBookingDto) {
    const initial = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { reservation: { include: { center: true } } },
    });
    if (!initial) throw new NotFoundException("Không tìm thấy booking");
    assertCenterStaffOrManager(actor, initial.reservation.center);

    return this.transactions.run("check_in", async (tx) => {
      await this.transactions.lock(tx, initial.reservation.centerId);
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { reservation: { include: { center: true } } },
      });
      assertCenterStaffOrManager(actor, booking.reservation.center);
      if (booking.status === "CHECKED_IN" || booking.status === "COMPLETED") {
        throw new ConflictException("Ca chơi này đã được check-in trước đó");
      }
      if (booking.status !== "CONFIRMED") {
        throw new ConflictException(
          "Không thể check-in booking chưa xác nhận hoặc đã hủy",
        );
      }
      const now = this.clock.now();
      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: "CHECKED_IN",
          checkedInAt: now,
          checkedInBy: actor.userId,
          checkInNote: data.note?.trim() || null,
        },
        include: { reservation: { include: { center: true } } },
      });
      await tx.bookingAuditLog.create({
        data: {
          centerId: booking.reservation.centerId,
          bookingId,
          action: "BOOKING_CHECKED_IN",
          actorUserId: actor.userId,
          actorRole: actor.role,
          ...(data.note?.trim() ? { reason: data.note.trim() } : {}),
        },
      });
      return bookingView(updated);
    });
  }

  /** Alobo "Đã chơi xong": đánh dấu đơn đã hoàn thành sau khi thanh toán. */
  async completeBooking(actor: Actor, bookingId: string) {
    const initial = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { reservation: { include: { center: true } } },
    });
    if (!initial) throw new NotFoundException("Không tìm thấy booking");
    assertCenterStaffOrManager(actor, initial.reservation.center);

    return this.transactions.run("complete_booking", async (tx) => {
      await this.transactions.lock(tx, initial.reservation.centerId);
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { reservation: { include: { center: true } } },
      });
      assertCenterStaffOrManager(actor, booking.reservation.center);
      if (booking.status === "COMPLETED") {
        throw new ConflictException("Ca chơi này đã được đánh dấu hoàn thành trước đó");
      }
      if (booking.status !== "CONFIRMED" && booking.status !== "CHECKED_IN") {
        throw new ConflictException(
          "Chỉ có thể hoàn thành booking đã xác nhận hoặc đã check-in",
        );
      }
      if (booking.paymentStatus !== "PAID") {
        throw new BadRequestException(
          "Đơn đặt sân cần được thanh toán trước khi chốt hoàn thành",
        );
      }
      const now = this.clock.now();
      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: "COMPLETED",
          checkedInAt: booking.checkedInAt ?? now,
          checkedInBy: booking.checkedInBy ?? actor.userId,
        },
        include: { reservation: { include: { center: true } } },
      });
      await tx.bookingAuditLog.create({
        data: {
          centerId: booking.reservation.centerId,
          bookingId,
          action: "BOOKING_COMPLETED",
          actorUserId: actor.userId,
          actorRole: actor.role,
        },
      });
      return bookingView(updated);
    });
  }

  async markNoShow(actor: Actor, bookingId: string) {
    const initial = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { reservation: { include: { center: true } } },
    });
    if (!initial) throw new NotFoundException("Không tìm thấy booking");
    assertCenterStaffOrManager(actor, initial.reservation.center);

    return this.transactions.run("mark_no_show", async (tx) => {
      await this.transactions.lock(tx, initial.reservation.centerId);
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { reservation: { include: { center: true } } },
      });
      assertCenterStaffOrManager(actor, booking.reservation.center);
      if (booking.status !== "CONFIRMED") {
        throw new ConflictException(
          "Chỉ có thể đánh dấu vắng mặt cho booking đã xác nhận và chưa check-in",
        );
      }
      const now = this.clock.now();
      await tx.slotAllocation.deleteMany({
        where: { reservationId: booking.reservationId },
      });
      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: "NO_SHOW",
          noShowAt: now,
        },
        include: { reservation: { include: { center: true } } },
      });
      await tx.bookingAuditLog.create({
        data: {
          centerId: booking.reservation.centerId,
          bookingId,
          action: "BOOKING_NO_SHOW",
          actorUserId: actor.userId,
          actorRole: actor.role,
        },
      });
      return bookingView(updated);
    });
  }

  async reschedule(
    actor: Actor,
    bookingId: string,
    data: RescheduleBookingDto,
  ) {
    const initial = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { reservation: { include: { center: true } } },
    });
    if (!initial) throw new NotFoundException("Không tìm thấy booking");
    assertCenterManager(actor, initial.reservation.center);

    const details = canonicalSelections(data.selections, 30);
    return this.transactions.run("reschedule", async (tx) => {
      await this.transactions.lock(tx, initial.reservation.centerId);
      const center = await this.centers.getInTransaction(
        tx,
        initial.reservation.centerId,
      );
      assertCenterManager(actor, center);
      await this.transactions.releaseExpired(tx, center.id);

      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { reservation: { include: { center: true } } },
      });
      if (
        booking.status === "CANCELLED" ||
        booking.status === "NO_SHOW" ||
        booking.status === "COMPLETED"
      ) {
        throw new ConflictException(
          "Không thể dời lịch cho booking đã hủy hoặc đã kết thúc",
        );
      }

      const newSelections = quoteSlots(
        center,
        this.clock.now(),
        data.date,
        details,
      );
      await tx.slotAllocation.deleteMany({
        where: { reservationId: booking.reservationId },
      });
      const updatedReservation = await tx.reservation.update({
        where: { id: booking.reservationId },
        data: {
          date: data.date,
          selections: newSelections as unknown as Prisma.InputJsonValue,
        },
      });
      await this.allocations.allocate(
        tx,
        updatedReservation,
        newSelections,
        center.slotGranularity,
      );

      await tx.bookingAuditLog.create({
        data: {
          centerId: center.id,
          bookingId,
          action: "BOOKING_RESCHEDULED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          reason: data.reason.trim(),
          metadata: {
            oldDate: booking.reservation.date,
            newDate: data.date,
            oldSelections: booking.reservation.selections,
            newSelections: newSelections as unknown as Prisma.InputJsonValue,
          },
        },
      });

      const refreshed = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { reservation: { include: { center: true } } },
      });
      return bookingView(refreshed);
    });
  }

  async forceCancel(actor: Actor, bookingId: string, data: ReasonRequiredDto) {
    const initial = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { reservation: { include: { center: true } } },
    });
    if (!initial) throw new NotFoundException("Không tìm thấy booking");
    assertCenterManager(actor, initial.reservation.center);

    return this.transactions.run("force_cancel", async (tx) => {
      await this.transactions.lock(tx, initial.reservation.centerId);
      const booking = await tx.booking.findUniqueOrThrow({
        where: { id: bookingId },
        include: { reservation: { include: { center: true } } },
      });
      assertCenterManager(actor, booking.reservation.center);
      if (booking.status === "CANCELLED") {
        throw new ConflictException("Booking đã bị hủy trước đó");
      }
      const now = this.clock.now();
      await tx.slotAllocation.deleteMany({
        where: { reservationId: booking.reservationId },
      });
      await tx.reservation.update({
        where: { id: booking.reservationId },
        data: { status: "CANCELLED" },
      });
      const updated = await tx.booking.update({
        where: { id: bookingId },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
          forceCancelReason: data.reason.trim(),
          forceCancelledBy: actor.userId,
        },
        include: { reservation: { include: { center: true } } },
      });
      await tx.bookingAuditLog.create({
        data: {
          centerId: booking.reservation.centerId,
          bookingId,
          action: "BOOKING_FORCE_CANCELLED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          reason: data.reason.trim(),
        },
      });
      return bookingView(updated);
    });
  }
}
