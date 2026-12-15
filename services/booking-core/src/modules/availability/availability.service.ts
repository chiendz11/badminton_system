import type { Actor } from "@badminton/auth-contracts";
import { Inject, Injectable } from "@nestjs/common";
import { assertCenterManager } from "../../common/auth/center-access";
import {
  calendarDate,
  fixedDates,
  slotTime,
} from "../../common/domain/calendar";
import { slotPrice } from "../../common/domain/pricing";
import { Clock } from "../../common/observability/telemetry";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { FullCenter } from "../centers/center.select";
import { CentersService } from "../centers/centers.service";
import { FixedRangeDto } from "./dto/availability.dto";
@Injectable()
export class AvailabilityService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(CentersService) private readonly centers: CentersService,
  ) {}
  async availability(centerId: string, date: string) {
    return this.calendar(await this.centers.center(centerId), date);
  }
  private async calendar(center: FullCenter, date: string) {
    calendarDate(date);
    const centerId = center.id;
    const step = center.slotGranularity === 30 ? 30 : 60;
    const stepMs = step * 60_000;
    const occupied = await this.prisma.slotAllocation.findMany({
      where: {
        court: { centerId },
        startsAt: { lt: slotTime(date, 1440) },
        endsAt: { gt: slotTime(date, 0) },
        reservation: {
          OR: [
            { status: "CONFIRMED" },
            { status: "HELD", expiresAt: { gt: this.clock.now() } },
          ],
        },
      },
      include: { reservation: { select: { status: true } } },
    });
    const blocks = await this.prisma.courtBlock.findMany({
      where: {
        centerId,
        cancelledAt: null,
        startsAt: { lt: slotTime(date, 1440) },
        endsAt: { gt: slotTime(date, 0) },
      },
    });
    const states = new Map<string, string>();
    for (const a of occupied) {
      for (
        let t = a.startsAt.getTime();
        t < a.endsAt.getTime();
        t += stepMs
      ) {
        const key = `${a.courtId}:${t}`;
        if (states.get(key) !== "CONFIRMED") {
          states.set(key, a.reservation.status);
        }
      }
    }
    const blockedKeys = new Set<string>();
    for (const block of blocks) {
      for (
        let t = block.startsAt.getTime();
        t < block.endsAt.getTime();
        t += stepMs
      ) {
        blockedKeys.add(`${block.courtId}:${t}`);
      }
    }
    return {
      centerId,
      date,
      slotGranularity: step,
      courts: center.courts.map((court) => ({
        ...court,
        slots: Array.from(
          { length: Math.floor((center.closeMinute - center.openMinute) / step) },
          (_, index) => {
            const minute = center.openMinute + index * step;
            const slotKey = `${court.id}:${slotTime(date, minute).getTime()}`;
            const state =
              !center.isActive || !court.isActive
                ? "CLOSED"
                : slotTime(date, minute) <= this.clock.now()
                  ? "PAST"
                  : blockedKeys.has(slotKey)
                    ? "BLOCKED"
                    : states.get(slotKey) === "CONFIRMED"
                      ? "BOOKED"
                      : states.has(slotKey)
                        ? "HELD"
                        : "AVAILABLE";
            return {
              minute,
              price: slotPrice(center.pricing, date, minute, step),
              state,
              available: state === "AVAILABLE",
            };
          },
        ),
      })),
    };
  }
  async fixedAvailability(actor: Actor, data: FixedRangeDto) {
    const center = await this.centers.center(data.centerId);
    assertCenterManager(actor, center);
    const dates = fixedDates(
      data.startDate,
      data.endDate,
      data.weekdays,
      this.clock.now(),
    );
    const calendars = await Promise.all(
      dates.map((date) => this.calendar(center, date)),
    );
    return {
      centerId: data.centerId,
      date: data.startDate,
      slotGranularity: calendars[0].slotGranularity,
      dates,
      courts: calendars[0].courts.map((court) => ({
        ...court,
        slots: court.slots.map((slot) => {
          const occurrences = calendars.map((calendar) =>
            calendar.courts
              .find((item) => item.id === court.id)!
              .slots.find((item) => item.minute === slot.minute)!,
          );
          const unavailable = occurrences.find((item) => !item.available);
          return {
            ...slot,
            price: occurrences.reduce((sum, item) => sum + item.price, 0),
            available: !unavailable,
            state: unavailable?.state || "AVAILABLE",
          };
        }),
      })),
    };
  }
}
