import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../../../generated/client";
import {
  assertCenterStaffOrManager,
} from "../../common/auth/center-access";
import { calendarDate, vietnamDate } from "../../common/domain/calendar";
import { buildVietQrUrl } from "../../common/domain/center-payment";
import { effectivePassStatus } from "../../common/domain/pass";
import {
  attemptExpiresAt,
  bookingStartsAt,
  paymentAttemptTtlSeconds,
} from "../../common/domain/payment";
import { Clock } from "../../common/observability/telemetry";
import { ListDto } from "../../common/http/list.dto";
import {
  FullBooking,
  QuoteSelection,
} from "../../infrastructure/database/booking-records";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { CentersService } from "../centers/centers.service";
import { bookingView } from "./booking.mapper";

export type OwnerPassPost = {
  id: string;
  status: string;
  resalePrice: number;
  interestCount: number;
};
export type OwnerPendingPayment = {
  paymentAttemptId: string;
  expiresAt: string;
  checkoutUrl: string;
};
@Injectable()
export class BookingsQueryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CentersService) private readonly centers: CentersService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}
  async listBookings(
    actor: Actor,
    query: ListDto,
    centerId?: string,
    admin = false,
  ) {
    for (const date of [query.date, query.dateFrom, query.dateTo])
      if (date) calendarDate(date);
    if (query.dateFrom && query.dateTo && query.dateTo < query.dateFrom)
      throw new BadRequestException("Khoảng ngày không hợp lệ");
    if (admin && actor.role === "user")
      throw new ForbiddenException("Cần quyền quản lý");
    const selectedCenter = centerId ?? query.centerId;
    if (centerId || (admin && selectedCenter))
      assertCenterStaffOrManager(
        actor,
        await this.centers.center(selectedCenter!),
      );
    const where: Prisma.BookingWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(!admin && !centerId
        ? { hiddenAt: null, ownerUserId: actor.userId }
        : {}),
      ...(query.search
        ? {
            OR: [
              {
                ownerUserName: { contains: query.search, mode: "insensitive" },
              },
              {
                reservation: {
                  center: {
                    name: { contains: query.search, mode: "insensitive" },
                  },
                },
              },
            ],
          }
        : {}),
      reservation: {
        ...(!admin && !centerId
          ? {}
          : actor.role === "staff"
            ? {
                centerId:
                  actor.centerId ?? "00000000-0000-0000-0000-000000000000",
              }
            : actor.role === "center_manager"
              ? {
                  center: {
                    managerId: actor.userId,
                    managerAuthVersion: actor.authVersion ?? 0,
                  },
                }
              : {}),
        ...(selectedCenter && actor.role !== "staff"
          ? { centerId: selectedCenter }
          : {}),
        ...(query.date
          ? { date: query.date }
          : query.dateFrom || query.dateTo
            ? { date: { gte: query.dateFrom, lte: query.dateTo } }
            : {}),
      },
    };
    const [rows, total] = await Promise.all([
      this.prisma.booking.findMany({
        where,
        include: { reservation: { include: { center: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.booking.count({ where }),
    ]);
    const own = !admin && !centerId;
    return {
      items: own
        ? await this.ownerViews(rows, actor.userId)
        : rows.map(bookingView),
      total,
      page: query.page,
      limit: query.limit,
    };
  }
  async get(actor: Actor, id: string) {
    const row = await this.prisma.booking.findUnique({
      where: { id },
      include: { reservation: { include: { center: true } } },
    });
    if (!row) throw new NotFoundException("Không tìm thấy booking");
    if (row.ownerUserId !== actor.userId) {
      assertCenterStaffOrManager(actor, row.reservation.center);
      return bookingView(row);
    }
    return (await this.ownerViews([row], actor.userId))[0];
  }

  async manualPaymentInfo(actor: Actor, id: string) {
    const booking = await this.prisma.booking.findUnique({
      where: { id },
      include: {
        reservation: {
          include: {
            center: { include: { paymentConfig: true } },
          },
        },
      },
    });
    if (!booking) throw new NotFoundException("Không tìm thấy booking");
    if (booking.ownerUserId !== actor.userId) {
      assertCenterStaffOrManager(actor, booking.reservation.center);
    }
    const res = booking.reservation;
    const center = res.center;
    const cfg = center.paymentConfig;
    const transferContent = `DATSAN ${booking.id.slice(0, 8).toUpperCase()}`;
    const startsAt =
      bookingStartsAt(res.date, res.selections) ??
      new Date(booking.createdAt.getTime() + paymentAttemptTtlSeconds() * 1000);
    const expiresAt = attemptExpiresAt(
      booking.createdAt,
      paymentAttemptTtlSeconds(),
      startsAt,
    );
    const vietQrUrl = cfg
      ? buildVietQrUrl({
          bankBin: cfg.bankBin,
          bankAccountNo: cfg.bankAccountNo,
          bankAccountName: cfg.bankAccountName,
          amount: res.totalPrice,
          transferContent,
        })
      : null;

    return {
      bookingId: booking.id,
      centerId: center.id,
      centerName: center.name,
      amount: res.totalPrice,
      paymentStatus: booking.paymentStatus,
      bookingStatus: booking.status,
      mode: cfg?.mode ?? "VIETQR_MANUAL",
      configured: Boolean(cfg),
      bankBin: cfg?.bankBin ?? null,
      bankAccountNo: cfg?.bankAccountNo ?? null,
      bankAccountName: cfg?.bankAccountName ?? null,
      transferContent,
      vietQrUrl,
      expiresAt: expiresAt.toISOString(),
      billImageFileId: booking.billImageFileId ?? null,
    };
  }
  /**
   * Owner-only extras for "my bookings": the owner's latest pass post on the
   * booking and the PENDING payment link they can resume. Two queries per
   * page, never shown to managers.
   */
  private async ownerViews(rows: FullBooking[], ownerUserId: string) {
    const ids = rows.map((row) => row.id);
    if (!ids.length) return [];
    const now = this.clock.now();
    const [posts, attempts] = await Promise.all([
      this.prisma.passPost.findMany({
        where: { bookingId: { in: ids } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        distinct: ["bookingId"],
        include: { _count: { select: { interests: true } } },
      }),
      this.prisma.paymentAttempt.findMany({
        where: {
          bookingId: { in: ids },
          userId: ownerUserId,
          status: "PENDING",
          expiresAt: { gt: now },
          checkoutUrl: { not: null },
        },
      }),
    ]);
    const postBy = new Map(posts.map((post) => [post.bookingId, post]));
    const attemptBy = new Map(attempts.map((a) => [a.bookingId, a]));
    return rows.map((row) => {
      const post = postBy.get(row.id);
      const attempt = attemptBy.get(row.id);
      // The latest post belongs to a previous owner when the booking was
      // bought on the pass market; that is not the viewer's listing.
      const passPost: OwnerPassPost | null =
        post && post.sellerUserId === row.ownerUserId
          ? {
              id: post.id,
              status: effectivePassStatus(post, now),
              resalePrice: post.resalePrice,
              interestCount: post._count.interests,
            }
          : null;
      const pendingPayment: OwnerPendingPayment | null =
        attempt && row.paymentStatus === "UNPAID"
          ? {
              paymentAttemptId: attempt.id,
              expiresAt: attempt.expiresAt.toISOString(),
              checkoutUrl: attempt.checkoutUrl!,
            }
          : null;
      return { ...bookingView(row), passPost, pendingPayment };
    });
  }
  async stats(actor: Actor, period = "month") {
    const bookings = await this.prisma.booking.findMany({
      where: { ownerUserId: actor.userId },
      include: { reservation: { include: { center: true } } },
    });
    const active = bookings.filter((b) => b.status === "CONFIRMED");
    const today = vietnamDate(this.clock.now()),
      end = new Date(today + "T12:00:00Z");
    const start = new Date(end);
    if (period === "week") start.setUTCDate(start.getUTCDate() - 7);
    else if (period === "year")
      start.setUTCFullYear(start.getUTCFullYear() - 1);
    else start.setUTCMonth(start.getUTCMonth() - 1);
    const startDate = start.toISOString().slice(0, 10);
    const current = bookings.filter(
      (b) => b.reservation.date >= startDate && b.reservation.date <= today,
    );
    const previousStart = new Date(
      start.getTime() - (end.getTime() - start.getTime()),
    )
      .toISOString()
      .slice(0, 10);
    const previous = bookings.filter(
      (b) =>
        b.reservation.date >= previousStart && b.reservation.date < startDate,
    );
    const summary = (rows: typeof bookings) => ({
      totalBookings: rows.length,
      completedBookings: rows.filter((b) => b.status === "CONFIRMED").length,
      cancelledBookings: rows.filter((b) => b.status === "CANCELLED").length,
      completionRate: rows.length
        ? (100 * rows.filter((b) => b.status === "CONFIRMED").length) /
          rows.length
        : 0,
    });
    const nowStats = summary(current),
      prevStats = summary(previous),
      change = (a: number, b: number) =>
        b ? (100 * (a - b)) / b : a ? 100 : 0;
    const monthlyStats = Array.from({ length: 12 }, (_, index) => ({
      month: index + 1,
      completed: 0,
      cancelled: 0,
    }));
    const centers = new Map<
      string,
      { centerId: string; centerName: string; bookingCount: number }
    >();
    for (const b of current) {
      const date = new Date(b.reservation.date + "T12:00:00Z");
      const month = monthlyStats[date.getUTCMonth()];
      if (b.status === "CONFIRMED") month.completed++;
      else month.cancelled++;
      const item = centers.get(b.reservation.centerId) ?? {
        centerId: b.reservation.centerId,
        centerName: b.reservation.center.name,
        bookingCount: 0,
      };
      item.bookingCount++;
      centers.set(item.centerId, item);
    }
    const timeCounts: Record<string, number> = {
      Sáng: 0,
      Trưa: 0,
      Chiều: 0,
      Tối: 0,
    };
    for (const booking of current.filter((b) => b.status === "CONFIRMED")) {
      for (const selection of booking.reservation
        .selections as unknown as QuoteSelection[]) {
        for (const minute of selection.slots) {
          const session =
            minute < 660
              ? "Sáng"
              : minute < 840
                ? "Trưa"
                : minute < 1080
                  ? "Chiều"
                  : "Tối";
          timeCounts[session]++;
        }
      }
    }
    const totalSlots = Object.values(timeCounts).reduce((a, b) => a + b, 0);
    const popular = Object.entries(timeCounts).sort((a, b) => b[1] - a[1])[0];
    return {
      timeStats: {
        percentages: Object.fromEntries(
          Object.entries(timeCounts).map(([session, count]) => [
            session,
            totalSlots ? Math.round((100 * count) / totalSlots) : 0,
          ]),
        ),
        popularTimeRange: totalSlots ? popular[0] : "Chưa có dữ liệu",
        popularCount: popular[1],
      },
      confirmed: active.length,
      cancelled: bookings.length - active.length,
      totalPrice: active.reduce((n, b) => n + b.reservation.totalPrice, 0),
      hours: active.reduce(
        (n, b) =>
          n +
          (b.reservation.selections as unknown as QuoteSelection[]).reduce(
            (m, s) => m + s.slots.length,
            0,
          ),
        0,
      ),
      overview: nowStats,
      comparison: {
        totalChange: change(nowStats.totalBookings, prevStats.totalBookings),
        completedChange: change(
          nowStats.completedBookings,
          prevStats.completedBookings,
        ),
        cancelledChange: change(
          nowStats.cancelledBookings,
          prevStats.cancelledBookings,
        ),
        pointsChange: 0,
      },
      monthlyStats,
      frequentCenters: [...centers.values()]
        .sort((a, b) => b.bookingCount - a.bookingCount)
        .slice(0, 5),
    };
  }
}
