import type { Actor } from "@badminton/auth-contracts";
import { discountedQuote } from "@badminton/booking-contracts";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Prisma } from "../../../generated/client";
import { assertCenterManager } from "../../common/auth/center-access";
import { quoteSlots } from "../../common/domain/booking-quote";
import { fixedDates } from "../../common/domain/calendar";
import {
  canonicalSelections,
  fingerprint,
} from "../../common/domain/selections";
import { idempotencyKey } from "../../common/http/idempotency-key";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import { FullBooking } from "../../infrastructure/database/booking-records";
import { BookingTransactions } from "../../infrastructure/database/booking-transactions.service";
import { OutboxService } from "../../infrastructure/outbox/outbox.service";
import { SlotAllocationService } from "../availability/slot-allocation.service";
import { CentersService } from "../centers/centers.service";
import { bookingView } from "./booking.mapper";
import { FixedBookingDto } from "./dto/fixed-booking.dto";
@Injectable()
export class FixedBookingsService {
  constructor(
    @Inject(BookingTransactions)
    private readonly transactions: BookingTransactions,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(CentersService) private readonly centers: CentersService,
    @Inject(SlotAllocationService)
    private readonly allocations: SlotAllocationService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
  ) {}
  async fixed(actor: Actor, data: FixedBookingDto, key?: string) {
    const idem = idempotencyKey(key),
      rangeDates = fixedDates(
        data.startDate,
        data.endDate,
        data.weekdays,
        this.clock.now(),
      ),
      occurrences = data.occurrences
        ?.map((item) => ({
          date: item.date,
          selections: canonicalSelections(item.selections, 30),
        }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      dates = occurrences?.map((item) => item.date) ?? rangeDates,
      details = canonicalSelections(data.selections, 30),
      hash = fingerprint({
        ...data,
        weekdays: [...data.weekdays].sort(),
        selections: details,
        occurrences,
      });
    if (
      new Set(dates).size !== dates.length ||
      dates.some((date) => !rangeDates.includes(date))
    )
      throw new BadRequestException("Ngày trong chuỗi cố định không hợp lệ");
    const result = await this.transactions.run("fixed", async (tx) => {
      await this.transactions.lock(tx, `fixed:${actor.userId}:${idem}`);
      await this.transactions.lock(tx, data.centerId);
      const center = await this.centers.getInTransaction(tx, data.centerId);
      assertCenterManager(actor, center);
      await this.transactions.releaseExpired(tx, data.centerId);
      const existing = await tx.bookingSeries.findUnique({
        where: {
          createdBy_idempotencyKey: {
            createdBy: actor.userId,
            idempotencyKey: idem,
          },
        },
        include: {
          bookings: { include: { reservation: { include: { center: true } } } },
        },
      });
      if (existing) {
        if (existing.fingerprint !== hash)
          throw new ConflictException("Idempotency-Key đã dùng cho lịch khác");
        return { bookings: existing.bookings, created: false };
      }
      const series = await tx.bookingSeries.create({
          data: {
            createdBy: actor.userId,
            idempotencyKey: idem,
            fingerprint: hash,
          },
        }),
        bookings: FullBooking[] = [],
        targetUserId =
          data.userId?.trim() ||
          `guest:${data.guestPhone?.trim() || randomUUID()}`,
        now = this.clock.now(),
        paidNow = Boolean(data.markPaid);
      for (const date of dates) {
        const selections = quoteSlots(
          center,
          now,
          date,
          occurrences?.find((item) => item.date === date)?.selections ??
            details,
        );
        const reservation = await tx.reservation.create({
          data: {
            centerId: data.centerId,
            userId: targetUserId,
            userName: data.userName.trim(),
            date,
            status: "CONFIRMED",
            expiresAt: now,
            idempotencyKey: `fixed-${series.id}-${date}`,
            fingerprint: hash,
            selections: selections as unknown as Prisma.InputJsonValue,
            ...discountedQuote(
              selections.reduce((sum, s) => sum + s.price, 0),
              selections.length,
              actor.userId === targetUserId ? actor.loyaltyPoints : 0,
            ),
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
            ownerUserId: reservation.userId,
            ownerUserName: reservation.userName,
            type: "FIXED",
            channel: "FIXED",
            seriesId: series.id,
            ...(data.guestPhone?.trim()
              ? { guestPhone: data.guestPhone.trim() }
              : {}),
            ...(paidNow
              ? {
                  paymentStatus: "PAID",
                  paidAt: now,
                  paymentApprovedBy: actor.userId,
                  paymentApprovedAt: now,
                }
              : {}),
          },
          include: { reservation: { include: { center: true } } },
        });
        bookings.push(booking);
      }
      await tx.bookingAuditLog.create({
        data: {
          centerId: data.centerId,
          bookingId: bookings[0]?.id ?? null,
          action: "FIXED_SERIES_CREATED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          metadata: {
            seriesId: series.id,
            targetUserId,
            guestPhone: data.guestPhone?.trim() ?? null,
            markPaid: paidNow,
            totalOccurrences: bookings.length,
          },
        },
      });
      if (!targetUserId.startsWith("guest:")) {
        await this.outbox.recordSeriesConfirmed(tx, {
          seriesId: series.id,
          centerId: data.centerId,
          recipientUserId: targetUserId,
          totalOccurrences: bookings.length,
          startDate: dates[0],
          endDate: dates[dates.length - 1],
        });
      }
      return { bookings, created: true };
    });
    if (result.created)
      this.telemetry.event(
        "fixed_created",
        { centerId: data.centerId, actorId: actor.userId },
        result.bookings.length,
      );
    return {
      items: result.bookings.map((b) => bookingView(b)),
      total: result.bookings.length,
    };
  }
}
