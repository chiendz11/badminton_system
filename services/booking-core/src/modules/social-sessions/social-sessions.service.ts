import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../../../generated/client";
import {
  assertCenterManager,
  assertCenterStaffOrManager,
} from "../../common/auth/center-access";
import { calendarDate, futureDate, slotTime } from "../../common/domain/calendar";
import { Clock } from "../../common/observability/telemetry";
import { Tx } from "../../infrastructure/database/booking-records";
import { BookingTransactions } from "../../infrastructure/database/booking-transactions.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { CentersService } from "../centers/centers.service";
import {
  CheckInParticipantDto,
  CreateSocialSessionDto,
  JoinSocialSessionDto,
  ListSocialSessionsDto,
} from "./dto/social-session.dto";

const PREPAID_HOLD_MINUTES = 15;
const ACTIVE_PARTICIPANT_STATUSES = [
  "PENDING_PAYMENT",
  "CONFIRMED",
  "CHECKED_IN",
] as const;

export interface UserReputationSummary {
  userId: string;
  completedCount: number;
  checkedInCount: number;
  noShowCount: number;
  lateCancelCount: number;
  hostedCompletedCount: number;
}

@Injectable()
export class SocialSessionsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingTransactions)
    private readonly transactions: BookingTransactions,
    @Inject(CentersService) private readonly centers: CentersService,
    @Inject(Clock) private readonly clock: Clock,
  ) {}

  async releaseExpiredParticipants(tx: Tx, sessionId: string, now: Date) {
    const expired = await tx.socialParticipant.findMany({
      where: {
        sessionId,
        status: "PENDING_PAYMENT",
        paymentExpiresAt: { lte: now },
      },
      select: { id: true, spotsCount: true },
    });
    if (!expired.length) return 0;

    const expiredIds = expired.map((row) => row.id);
    const freedSpots = expired.reduce((sum, row) => sum + row.spotsCount, 0);

    const updated = await tx.socialParticipant.updateMany({
      where: { id: { in: expiredIds }, status: "PENDING_PAYMENT" },
      data: {
        status: "CANCELLED",
        cancelledAt: now,
        note: "Hết hạn giữ suất 15 phút chưa thanh toán",
      },
    });
    if (updated.count === 0) return 0;

    const session = await tx.socialSession.findUnique({
      where: { id: sessionId },
      select: { reservedSpots: true, maxPlayers: true, status: true },
    });
    if (!session) return updated.count;

    const nextReserved = Math.max(0, session.reservedSpots - freedSpots);
    const nextStatus =
      session.status === "FULL" && nextReserved < session.maxPlayers
        ? "OPEN"
        : session.status;

    await tx.socialSession.update({
      where: { id: sessionId },
      data: {
        reservedSpots: nextReserved,
        status: nextStatus,
      },
    });

    return updated.count;
  }

  private async sweepExpiredAcrossOpenSessions(now: Date) {
    const expiredGroups = await this.prisma.socialParticipant.findMany({
      where: {
        status: "PENDING_PAYMENT",
        paymentExpiresAt: { lte: now },
      },
      select: { sessionId: true },
      distinct: ["sessionId"],
      take: 25,
    });
    for (const group of expiredGroups) {
      await this.transactions.run("social_session_release_expired", async (tx) => {
        const session = await tx.socialSession.findUnique({
          where: { id: group.sessionId },
          select: { centerId: true },
        });
        if (!session) return;
        await this.transactions.lock(tx, session.centerId);
        await this.releaseExpiredParticipants(tx, group.sessionId, now);
      });
    }
  }

  async create(actor: Actor, dto: CreateSocialSessionDto) {
    const now = this.clock.now();
    const title = dto.title.trim();
    if (title.length < 3) {
      throw new BadRequestException("Tiêu đề kèo giao lưu quá ngắn");
    }

    if (dto.hostType === "PLAYER") {
      if (!dto.bookingId) {
        throw new BadRequestException("Cần chọn đơn đặt sân để mở kèo giao lưu");
      }
      const booking = await this.prisma.booking.findUnique({
        where: { id: dto.bookingId },
        include: {
          socialSession: { select: { id: true } },
          reservation: {
            include: {
              center: {
                select: {
                  id: true,
                  name: true,
                  address: true,
                  isActive: true,
                },
              },
              allocations: {
                include: { court: { select: { name: true } } },
                orderBy: [{ startsAt: "asc" }, { id: "asc" }],
              },
            },
          },
        },
      });
      if (!booking) {
        throw new NotFoundException("Không tìm thấy đơn đặt sân");
      }
      if (booking.ownerUserId !== actor.userId) {
        throw new ForbiddenException("Bạn không sở hữu đơn đặt sân này");
      }
      if (
        booking.status !== "CONFIRMED" ||
        booking.paymentStatus !== "PAID"
      ) {
        throw new BadRequestException(
          "Chỉ có thể mở kèo từ đơn đặt sân đã xác nhận và đã thanh toán",
        );
      }
      if (booking.checkedInAt) {
        throw new BadRequestException(
          "Đơn đặt sân đã check-in không thể tạo kèo mới",
        );
      }
      if (booking.socialSession) {
        throw new ConflictException(
          "Đơn đặt sân này đã được mở kèo giao lưu trước đó",
        );
      }
      if (!booking.reservation.allocations.length) {
        throw new BadRequestException("Đơn đặt sân chưa có khung giờ hợp lệ");
      }

      const startsAt = booking.reservation.allocations[0].startsAt;
      const endsAt = booking.reservation.allocations.reduce(
        (max, slot) => (slot.endsAt > max ? slot.endsAt : max),
        booking.reservation.allocations[0].endsAt,
      );
      if (endsAt <= now) {
        throw new BadRequestException("Không thể mở kèo cho ca chơi đã kết thúc");
      }

      const courtNames = Array.from(
        new Set(booking.reservation.allocations.map((s) => s.court.name)),
      ).sort();

      this.validatePlayerPaymentQr(dto);

      const created = await this.prisma.socialSession.create({
        data: {
          hostType: "PLAYER",
          hostUserId: actor.userId,
          hostDisplayName: actor.name || booking.ownerUserName || "Trưởng nhóm",
          centerId: booking.reservation.centerId,
          bookingId: booking.id,
          courtBlockIds: [],
          courtNames,
          startsAt,
          endsAt,
          title,
          description: dto.description?.trim() || null,
          skillLevel: dto.skillLevel ?? "ALL",
          maxPlayers: dto.maxPlayers,
          reservedSpots: 0,
          feeMale: dto.feeMale,
          feeFemale: dto.feeFemale,
          paymentMode: dto.paymentMode,
          hostQrBankCode: dto.hostQrBankCode?.trim() || null,
          hostQrAccountNumber: dto.hostQrAccountNumber?.trim() || null,
          hostQrAccountName: dto.hostQrAccountName?.trim() || null,
          hostQrImageUrl: dto.hostQrImageUrl?.trim() || null,
          freeCancelBeforeHours: dto.freeCancelBeforeHours ?? 6,
          status: "OPEN",
        },
      });
      return this.get(created.id, actor);
    }

    // hostType === "CENTER"
    if (
      !dto.centerId ||
      !dto.courtIds?.length ||
      !dto.date ||
      dto.startMinute === undefined ||
      dto.endMinute === undefined
    ) {
      throw new BadRequestException(
        "Chủ sân mở kèo cần chọn cụm sân, danh sách sân, ngày và khung giờ",
      );
    }
    futureDate(dto.date, now);
    if (
      dto.startMinute % 60 !== 0 ||
      dto.endMinute % 60 !== 0 ||
      dto.endMinute <= dto.startMinute
    ) {
      throw new BadRequestException(
        "Khung giờ xé vé phải là bội số của 60 phút và giờ kết thúc lớn hơn giờ bắt đầu",
      );
    }
    const startsAt = slotTime(dto.date, dto.startMinute);
    const endsAt = slotTime(dto.date, dto.endMinute);
    if (endsAt <= now) {
      throw new BadRequestException("Khung giờ mở kèo phải nằm ở hiện tại hoặc tương lai");
    }

    const sessionId = await this.transactions.run(
      "social_session_create_center",
      async (tx) => {
        await this.transactions.lock(tx, dto.centerId!);
        const center = await this.centers.getInTransaction(tx, dto.centerId!);
        assertCenterManager(actor, center);
        await this.transactions.releaseExpired(tx, dto.centerId!);

        if (
          dto.startMinute! < center.openMinute ||
          dto.endMinute! > center.closeMinute
        ) {
          throw new BadRequestException(
            "Khung giờ xé vé nằm ngoài giờ hoạt động của cụm sân",
          );
        }

        const activeCourtsById = new Map(
          center.courts.filter((c) => c.isActive).map((c) => [c.id, c]),
        );
        const courtNames: string[] = [];
        for (const courtId of dto.courtIds!) {
          const court = activeCourtsById.get(courtId);
          if (!court) {
            throw new BadRequestException(
              "Sân không thuộc cụm sân hoặc đã ngưng hoạt động",
            );
          }
          courtNames.push(court.name);
        }

        const slotOverlaps = await tx.slotAllocation.count({
          where: {
            courtId: { in: dto.courtIds },
            startsAt: { lt: endsAt },
            endsAt: { gt: startsAt },
          },
        });
        if (slotOverlaps > 0) {
          throw new ConflictException(
            "Không thể mở kèo vì sân đang có khách giữ chỗ hoặc đã đặt trong khung giờ này",
          );
        }

        const blockOverlaps = await tx.courtBlock.count({
          where: {
            courtId: { in: dto.courtIds },
            cancelledAt: null,
            startsAt: { lt: endsAt },
            endsAt: { gt: startsAt },
          },
        });
        if (blockOverlaps > 0) {
          throw new ConflictException(
            "Sân đã bị khóa bảo trì hoặc có kèo xé vé khác trong khung giờ này",
          );
        }

        const blocks = await Promise.all(
          dto.courtIds!.map((courtId) =>
            tx.courtBlock.create({
              data: {
                centerId: center.id,
                courtId,
                type: "INTERNAL_EVENT",
                startsAt,
                endsAt,
                reason: `Xé vé / Giao lưu: ${title}`,
                createdBy: actor.userId,
              },
              select: { id: true },
            }),
          ),
        );

        let qrBankCode = dto.hostQrBankCode?.trim() || null;
        let qrAccountNumber = dto.hostQrAccountNumber?.trim() || null;
        let qrAccountName = dto.hostQrAccountName?.trim() || null;
        const qrImageUrl = dto.hostQrImageUrl?.trim() || null;

        if (dto.paymentMode === "PREPAID_QR" && !qrImageUrl && !qrAccountNumber) {
          const paymentConfig = await tx.centerPaymentConfig.findUnique({
            where: { centerId: center.id },
            select: {
              bankBin: true,
              bankAccountNo: true,
              bankAccountName: true,
            },
          });
          if (paymentConfig) {
            qrBankCode = paymentConfig.bankBin;
            qrAccountNumber = paymentConfig.bankAccountNo;
            qrAccountName = paymentConfig.bankAccountName;
          }
        }

        if (
          dto.paymentMode === "PREPAID_QR" &&
          !qrImageUrl &&
          (!qrBankCode || !qrAccountNumber || !qrAccountName)
        ) {
          throw new BadRequestException(
            "Cụm sân cần cấu hình QR thanh toán hoặc nhập thông tin QR để dùng chế độ trả trước",
          );
        }

        const session = await tx.socialSession.create({
          data: {
            hostType: "CENTER",
            hostUserId: actor.userId,
            hostDisplayName: center.name,
            centerId: center.id,
            courtBlockIds: blocks.map((b) => b.id),
            courtNames: Array.from(new Set(courtNames)).sort(),
            startsAt,
            endsAt,
            title,
            description: dto.description?.trim() || null,
            skillLevel: dto.skillLevel ?? "ALL",
            maxPlayers: dto.maxPlayers,
            reservedSpots: 0,
            feeMale: dto.feeMale,
            feeFemale: dto.feeFemale,
            paymentMode: dto.paymentMode,
            hostQrBankCode: qrBankCode,
            hostQrAccountNumber: qrAccountNumber,
            hostQrAccountName: qrAccountName,
            hostQrImageUrl: qrImageUrl,
            freeCancelBeforeHours: dto.freeCancelBeforeHours ?? 6,
            status: "OPEN",
          },
          select: { id: true },
        });
        return session.id;
      },
    );

    return this.get(sessionId, actor);
  }

  private validatePlayerPaymentQr(dto: CreateSocialSessionDto) {
    if (dto.paymentMode !== "PREPAID_QR") return;
    const hasImage = Boolean(dto.hostQrImageUrl?.trim());
    const hasBank = Boolean(
      dto.hostQrBankCode?.trim() &&
        dto.hostQrAccountNumber?.trim() &&
        dto.hostQrAccountName?.trim(),
    );
    if (!hasImage && !hasBank) {
      throw new BadRequestException(
        "Chế độ chuyển khoản QR trả trước cần ảnh QR hoặc đủ thông tin ngân hàng, STK và chủ tài khoản",
      );
    }
  }

  async list(query: ListSocialSessionsDto, actor?: Actor) {
    const now = this.clock.now();
    await this.sweepExpiredAcrossOpenSessions(now);

    const where: Prisma.SocialSessionWhereInput = {};
    if (query.centerId) where.centerId = query.centerId;
    if (query.skillLevel && query.skillLevel !== "ALL") {
      where.skillLevel = query.skillLevel;
    }
    if (query.status) {
      where.status = query.status;
    } else if (!query.mine) {
      where.status = { in: ["OPEN", "FULL", "IN_PROGRESS"] };
    }
    if (query.date) {
      calendarDate(query.date);
      where.startsAt = {
        gte: slotTime(query.date, 0),
        lt: slotTime(query.date, 1440),
      };
    }
    if (query.area?.trim()) {
      const area = query.area.trim();
      where.center = {
        OR: [
          { address: { contains: area, mode: "insensitive" } },
          { name: { contains: area, mode: "insensitive" } },
        ],
      };
    }
    if (query.mine === "host") {
      if (!actor) throw new ForbiddenException("Cần đăng nhập để xem kèo bạn mở");
      where.hostUserId = actor.userId;
    } else if (query.mine === "joined") {
      if (!actor) throw new ForbiddenException("Cần đăng nhập để xem kèo đã tham gia");
      where.participants = {
        some: {
          userId: actor.userId,
          status: { in: [...ACTIVE_PARTICIPANT_STATUSES, "NO_SHOW"] },
        },
      };
    }

    const rows = await this.prisma.socialSession.findMany({
      where,
      include: {
        center: {
          select: {
            id: true,
            name: true,
            address: true,
            managerId: true,
            managerAuthVersion: true,
          },
        },
        participants: {
          where: {
            status: { in: [...ACTIVE_PARTICIPANT_STATUSES, "NO_SHOW"] },
          },
          orderBy: [{ createdAt: "asc" }],
        },
      },
      orderBy: [{ startsAt: "asc" }, { createdAt: "desc" }],
      take: 100,
    });

    const filtered =
      query.hasAvailableSpots === "true"
        ? rows.filter((row) => row.reservedSpots < row.maxPlayers)
        : rows;

    const hostReps = await this.reputationsFor(
      Array.from(new Set(filtered.map((r) => r.hostUserId))),
    );

    return {
      items: filtered.map((row) =>
        this.presentSessionSummary(row, actor, hostReps.get(row.hostUserId)),
      ),
    };
  }

  async get(sessionId: string, actor?: Actor) {
    const now = this.clock.now();
    const exists = await this.prisma.socialSession.findUnique({
      where: { id: sessionId },
      select: { id: true, centerId: true },
    });
    if (!exists) {
      throw new NotFoundException("Không tìm thấy kèo giao lưu");
    }

    await this.transactions.run("social_session_refresh", async (tx) => {
      await this.transactions.lock(tx, exists.centerId);
      await this.releaseExpiredParticipants(tx, sessionId, now);
    });

    const session = await this.prisma.socialSession.findUnique({
      where: { id: sessionId },
      include: {
        center: {
          select: {
            id: true,
            name: true,
            address: true,
            managerId: true,
            managerAuthVersion: true,
          },
        },
        participants: {
          orderBy: [{ createdAt: "asc" }],
        },
      },
    });
    if (!session) {
      throw new NotFoundException("Không tìm thấy kèo giao lưu");
    }

    const userIds = Array.from(
      new Set([
        session.hostUserId,
        ...session.participants.map((p) => p.userId),
      ]),
    );
    const reps = await this.reputationsFor(userIds);
    const isHostOrManager = this.canManageSession(actor, session, session.center);
    const activeJoined = Boolean(
      actor &&
        session.participants.some(
          (p) =>
            p.userId === actor.userId &&
            (ACTIVE_PARTICIPANT_STATUSES as readonly string[]).includes(
              p.status,
            ),
        ),
    );
    const showPaymentQr =
      session.paymentMode === "PREPAID_QR" && (isHostOrManager || activeJoined);

    return {
      ...this.presentSessionSummary(session, actor, reps.get(session.hostUserId)),
      description: session.description,
      courtBlockIds: session.courtBlockIds,
      bookingId: session.bookingId,
      canManage: isHostOrManager,
      paymentQr: showPaymentQr
        ? {
            bankCode: session.hostQrBankCode,
            accountNumber: session.hostQrAccountNumber,
            accountName: session.hostQrAccountName,
            imageUrl: session.hostQrImageUrl,
          }
        : null,
      participants: session.participants
        .filter((p) => p.status !== "CANCELLED" || isHostOrManager || p.userId === actor?.userId)
        .map((p) => ({
          id: p.id,
          sessionId: p.sessionId,
          userId: p.userId,
          displayName: p.displayName,
          phone: isHostOrManager || p.userId === actor?.userId ? p.phone : null,
          gender: p.gender,
          spotsCount: p.spotsCount,
          totalFee: p.totalFee,
          status: p.status,
          paymentStatus: p.paymentStatus,
          paymentExpiresAt: p.paymentExpiresAt?.toISOString() ?? null,
          paymentConfirmedAt: p.paymentConfirmedAt?.toISOString() ?? null,
          checkedInAt: p.checkedInAt?.toISOString() ?? null,
          cancelledAt: p.cancelledAt?.toISOString() ?? null,
          lateCancel: p.lateCancel,
          note: p.note,
          createdAt: p.createdAt.toISOString(),
          reputation: reps.get(p.userId) ?? this.emptyReputation(p.userId),
        })),
    };
  }

  async join(actor: Actor, sessionId: string, dto: JoinSocialSessionDto) {
    const now = this.clock.now();
    const spotsCount = dto.spotsCount ?? 1;

    await this.transactions.run("social_session_join", async (tx) => {
      const target = await tx.socialSession.findUnique({
        where: { id: sessionId },
        select: { centerId: true },
      });
      if (!target) {
        throw new NotFoundException("Không tìm thấy kèo giao lưu");
      }

      await this.transactions.lock(tx, target.centerId);
      await this.releaseExpiredParticipants(tx, sessionId, now);

      const session = await tx.socialSession.findUnique({
        where: { id: sessionId },
      });
      if (!session) {
        throw new NotFoundException("Không tìm thấy kèo giao lưu");
      }
      if (session.hostUserId === actor.userId) {
        throw new BadRequestException(
          "Người mở kèo không cần đăng ký tham gia vào kèo của chính mình",
        );
      }
      if (session.status === "CANCELLED" || session.status === "COMPLETED") {
        throw new BadRequestException("Kèo giao lưu đã kết thúc hoặc bị hủy");
      }
      if (session.startsAt <= now && session.status !== "OPEN") {
        throw new BadRequestException("Kèo giao lưu đã bắt đầu hoặc đã đủ người");
      }
      if (session.status !== "OPEN") {
        throw new ConflictException("Kèo giao lưu hiện đã đủ số người tham gia");
      }

      const existing = await tx.socialParticipant.findUnique({
        where: {
          sessionId_userId: { sessionId, userId: actor.userId },
        },
      });
      if (
        existing &&
        (ACTIVE_PARTICIPANT_STATUSES as readonly string[]).includes(existing.status)
      ) {
        throw new ConflictException("Bạn đã đăng ký tham gia kèo này rồi");
      }

      if (session.reservedSpots + spotsCount > session.maxPlayers) {
        throw new ConflictException(
          `Kèo chỉ còn ${Math.max(0, session.maxPlayers - session.reservedSpots)} suất trống`,
        );
      }

      const unitFee = dto.gender === "FEMALE" ? session.feeFemale : session.feeMale;
      const totalFee = unitFee * spotsCount;
      const isPrepaid = session.paymentMode === "PREPAID_QR";
      const nextStatus = isPrepaid ? "PENDING_PAYMENT" : "CONFIRMED";
      const paymentExpiresAt = isPrepaid
        ? new Date(now.getTime() + PREPAID_HOLD_MINUTES * 60_000)
        : null;

      if (existing) {
        await tx.socialParticipant.update({
          where: { id: existing.id },
          data: {
            displayName: actor.name || "Người chơi",
            phone: dto.phone?.trim() || null,
            gender: dto.gender,
            spotsCount,
            totalFee,
            status: nextStatus,
            paymentStatus: "UNPAID",
            paymentExpiresAt,
            paymentConfirmedAt: null,
            checkedInAt: null,
            cancelledAt: null,
            lateCancel: false,
            note: dto.note?.trim() || null,
          },
        });
      } else {
        await tx.socialParticipant.create({
          data: {
            sessionId,
            userId: actor.userId,
            displayName: actor.name || "Người chơi",
            phone: dto.phone?.trim() || null,
            gender: dto.gender,
            spotsCount,
            totalFee,
            status: nextStatus,
            paymentStatus: "UNPAID",
            paymentExpiresAt,
            note: dto.note?.trim() || null,
          },
        });
      }

      const nextReserved = session.reservedSpots + spotsCount;
      await tx.socialSession.update({
        where: { id: sessionId },
        data: {
          reservedSpots: nextReserved,
          status: nextReserved >= session.maxPlayers ? "FULL" : "OPEN",
        },
      });
    });

    return this.get(sessionId, actor);
  }

  async cancelParticipation(actor: Actor, sessionId: string) {
    const now = this.clock.now();

    await this.transactions.run("social_session_cancel_part", async (tx) => {
      const target = await tx.socialSession.findUnique({
        where: { id: sessionId },
        select: { centerId: true },
      });
      if (!target) {
        throw new NotFoundException("Không tìm thấy kèo giao lưu");
      }
      await this.transactions.lock(tx, target.centerId);
      await this.releaseExpiredParticipants(tx, sessionId, now);

      const session = await tx.socialSession.findUnique({
        where: { id: sessionId },
      });
      if (!session) {
        throw new NotFoundException("Không tìm thấy kèo giao lưu");
      }

      const participant = await tx.socialParticipant.findUnique({
        where: {
          sessionId_userId: { sessionId, userId: actor.userId },
        },
      });
      if (
        !participant ||
        !(ACTIVE_PARTICIPANT_STATUSES as readonly string[]).includes(
          participant.status,
        )
      ) {
        throw new NotFoundException("Bạn chưa có suất tham gia đang hoạt động trong kèo này");
      }

      if (participant.status === "CHECKED_IN") {
        throw new BadRequestException("Bạn đã check-in vào sân nên không thể hủy suất");
      }

      if (
        session.paymentMode === "PREPAID_QR" &&
        participant.paymentStatus === "PAID"
      ) {
        throw new BadRequestException(
          "Vé đã thanh toán QR không hoàn tiền. Vui lòng nhắn trong phòng chat nhóm của kèo để nhượng lại suất cho người khác.",
        );
      }

      const hoursRemaining =
        (session.startsAt.getTime() - now.getTime()) / 3_600_000;
      const isLateCancel =
        session.paymentMode === "PAY_AT_COURT" &&
        hoursRemaining < session.freeCancelBeforeHours;

      await tx.socialParticipant.update({
        where: { id: participant.id },
        data: {
          status: "CANCELLED",
          cancelledAt: now,
          lateCancel: isLateCancel,
          paymentExpiresAt: null,
        },
      });

      const nextReserved = Math.max(0, session.reservedSpots - participant.spotsCount);
      await tx.socialSession.update({
        where: { id: sessionId },
        data: {
          reservedSpots: nextReserved,
          status:
            session.status === "FULL" && nextReserved < session.maxPlayers
              ? "OPEN"
              : session.status,
        },
      });
    });

    return this.get(sessionId, actor);
  }

  async confirmPayment(actor: Actor, sessionId: string, participantId: string) {
    const now = this.clock.now();
    await this.transactions.run("social_session_confirm_payment", async (tx) => {
      const session = await tx.socialSession.findUnique({
        where: { id: sessionId },
        include: {
          center: {
            select: {
              id: true,
              managerId: true,
              managerAuthVersion: true,
            },
          },
        },
      });
      if (!session) throw new NotFoundException("Không tìm thấy kèo giao lưu");
      this.assertSessionOperator(actor, session, session.center);

      await this.transactions.lock(tx, session.centerId);
      await this.releaseExpiredParticipants(tx, sessionId, now);

      const participant = await tx.socialParticipant.findFirst({
        where: { id: participantId, sessionId },
      });
      if (!participant) {
        throw new NotFoundException("Không tìm thấy người tham gia");
      }
      if (participant.status === "CANCELLED" || participant.status === "NO_SHOW") {
        throw new ConflictException("Suất tham gia này đã hủy hoặc vắng mặt");
      }

      await tx.socialParticipant.update({
        where: { id: participantId },
        data: {
          paymentStatus: "PAID",
          status:
            participant.status === "PENDING_PAYMENT"
              ? "CONFIRMED"
              : participant.status,
          paymentConfirmedAt: now,
          paymentExpiresAt: null,
        },
      });
    });

    return this.get(sessionId, actor);
  }

  async checkInParticipant(
    actor: Actor,
    sessionId: string,
    participantId: string,
    dto: CheckInParticipantDto,
  ) {
    const now = this.clock.now();
    await this.transactions.run("social_session_checkin", async (tx) => {
      const session = await tx.socialSession.findUnique({
        where: { id: sessionId },
        include: {
          center: {
            select: {
              id: true,
              managerId: true,
              managerAuthVersion: true,
            },
          },
        },
      });
      if (!session) throw new NotFoundException("Không tìm thấy kèo giao lưu");
      this.assertSessionOperator(actor, session, session.center);
      if (session.status === "CANCELLED") {
        throw new BadRequestException("Kèo giao lưu đã bị hủy");
      }

      const participant = await tx.socialParticipant.findFirst({
        where: { id: participantId, sessionId },
      });
      if (!participant) {
        throw new NotFoundException("Không tìm thấy người tham gia");
      }
      if (participant.status === "CANCELLED") {
        throw new BadRequestException("Suất tham gia đã hủy không thể check-in");
      }

      await tx.socialParticipant.update({
        where: { id: participantId },
        data: {
          status: "CHECKED_IN",
          checkedInAt: participant.checkedInAt ?? now,
          ...(dto.markPaid ? { paymentStatus: "PAID", paymentConfirmedAt: now } : {}),
          ...(dto.note !== undefined ? { note: dto.note.trim() || null } : {}),
        },
      });

      if (session.status === "OPEN" || session.status === "FULL") {
        await tx.socialSession.update({
          where: { id: sessionId },
          data: { status: "IN_PROGRESS" },
        });
      }
    });

    return this.get(sessionId, actor);
  }

  async markNoShow(actor: Actor, sessionId: string, participantId: string) {
    await this.transactions.run("social_session_noshow", async (tx) => {
      const session = await tx.socialSession.findUnique({
        where: { id: sessionId },
        include: {
          center: {
            select: {
              id: true,
              managerId: true,
              managerAuthVersion: true,
            },
          },
        },
      });
      if (!session) throw new NotFoundException("Không tìm thấy kèo giao lưu");
      this.assertSessionOperator(actor, session, session.center);

      const participant = await tx.socialParticipant.findFirst({
        where: { id: participantId, sessionId },
      });
      if (!participant) {
        throw new NotFoundException("Không tìm thấy người tham gia");
      }
      if (participant.status === "CHECKED_IN") {
        throw new BadRequestException("Người chơi đã check-in không thể đánh dấu vắng mặt");
      }
      if (participant.status === "CANCELLED") {
        throw new BadRequestException("Suất tham gia đã hủy");
      }

      await tx.socialParticipant.update({
        where: { id: participantId },
        data: { status: "NO_SHOW" },
      });
    });

    return this.get(sessionId, actor);
  }

  async completeSession(actor: Actor, sessionId: string) {
    const session = await this.prisma.socialSession.findUnique({
      where: { id: sessionId },
      include: {
        center: {
          select: {
            id: true,
            managerId: true,
            managerAuthVersion: true,
          },
        },
      },
    });
    if (!session) throw new NotFoundException("Không tìm thấy kèo giao lưu");
    this.assertSessionManagerOrPlayerHost(actor, session, session.center);
    if (session.status === "CANCELLED") {
      throw new BadRequestException("Kèo đã hủy không thể hoàn thành");
    }

    await this.prisma.socialSession.update({
      where: { id: sessionId },
      data: { status: "COMPLETED" },
    });

    return this.get(sessionId, actor);
  }

  async cancelSession(actor: Actor, sessionId: string) {
    const now = this.clock.now();
    await this.transactions.run("social_session_cancel", async (tx) => {
      const session = await tx.socialSession.findUnique({
        where: { id: sessionId },
        include: {
          center: {
            select: {
              id: true,
              managerId: true,
              managerAuthVersion: true,
            },
          },
        },
      });
      if (!session) throw new NotFoundException("Không tìm thấy kèo giao lưu");
      this.assertSessionManagerOrPlayerHost(actor, session, session.center);
      if (session.status === "COMPLETED") {
        throw new BadRequestException("Kèo đã hoàn thành không thể hủy");
      }

      await tx.socialSession.update({
        where: { id: sessionId },
        data: { status: "CANCELLED" },
      });

      if (session.courtBlockIds.length > 0) {
        await tx.courtBlock.updateMany({
          where: {
            id: { in: session.courtBlockIds },
            cancelledAt: null,
          },
          data: { cancelledAt: now },
        });
      }
    });

    return this.get(sessionId, actor);
  }

  async getReputation(userId: string): Promise<UserReputationSummary> {
    const map = await this.reputationsFor([userId]);
    return map.get(userId) ?? this.emptyReputation(userId);
  }

  async getInternalSummary(sessionId: string) {
    const session = await this.prisma.socialSession.findUnique({
      where: { id: sessionId },
      include: {
        participants: {
          where: {
            status: { in: [...ACTIVE_PARTICIPANT_STATUSES] },
          },
          select: { userId: true },
        },
      },
    });
    if (!session) {
      throw new NotFoundException("Không tìm thấy kèo giao lưu");
    }
    const memberUserIds = Array.from(
      new Set([
        session.hostUserId,
        ...session.participants.map((p) => p.userId),
      ]),
    ).sort();

    return {
      id: session.id,
      title: session.title,
      hostUserId: session.hostUserId,
      status: session.status,
      memberUserIds,
    };
  }

  private emptyReputation(userId: string): UserReputationSummary {
    return {
      userId,
      completedCount: 0,
      checkedInCount: 0,
      noShowCount: 0,
      lateCancelCount: 0,
      hostedCompletedCount: 0,
    };
  }

  private async reputationsFor(
    userIds: string[],
  ): Promise<Map<string, UserReputationSummary>> {
    const result = new Map<string, UserReputationSummary>();
    for (const userId of userIds) result.set(userId, this.emptyReputation(userId));
    if (!userIds.length) return result;

    const [parts, hosted] = await Promise.all([
      this.prisma.socialParticipant.findMany({
        where: { userId: { in: userIds } },
        select: {
          userId: true,
          status: true,
          lateCancel: true,
          session: { select: { status: true } },
        },
      }),
      this.prisma.socialSession.findMany({
        where: { hostUserId: { in: userIds }, status: "COMPLETED" },
        select: { hostUserId: true },
      }),
    ]);

    for (const part of parts) {
      const rep = result.get(part.userId);
      if (!rep) continue;
      if (part.status === "CHECKED_IN") {
        rep.checkedInCount += 1;
        rep.completedCount += 1;
      } else if (
        part.status === "CONFIRMED" &&
        part.session.status === "COMPLETED"
      ) {
        rep.completedCount += 1;
      } else if (part.status === "NO_SHOW") {
        rep.noShowCount += 1;
      } else if (part.status === "CANCELLED" && part.lateCancel) {
        rep.lateCancelCount += 1;
      }
    }

    for (const row of hosted) {
      const rep = result.get(row.hostUserId);
      if (rep) rep.hostedCompletedCount += 1;
    }

    return result;
  }

  private canManageSession(
    actor: Actor | undefined,
    session: { hostType: string; hostUserId: string; centerId: string },
    center: { id: string; managerId: string; managerAuthVersion: number },
  ): boolean {
    if (!actor) return false;
    if (actor.role === "super_admin") return true;
    if (session.hostUserId === actor.userId) return true;
    if (session.hostType === "CENTER") {
      if (actor.role === "staff") {
        return actor.centerId === center.id;
      }
      if (actor.role === "center_manager") {
        return (
          center.managerId === actor.userId &&
          (center.managerAuthVersion ?? 0) === (actor.authVersion ?? 0)
        );
      }
    }
    return false;
  }

  private assertSessionOperator(
    actor: Actor,
    session: { hostType: string; hostUserId: string; centerId: string },
    center: { id: string; managerId: string; managerAuthVersion: number },
  ) {
    if (session.hostType === "PLAYER") {
      if (actor.role !== "super_admin" && session.hostUserId !== actor.userId) {
        throw new ForbiddenException(
          "Chỉ trưởng nhóm mở kèo mới có quyền duyệt thanh toán hoặc check-in",
        );
      }
      return;
    }
    assertCenterStaffOrManager(actor, center);
  }

  private assertSessionManagerOrPlayerHost(
    actor: Actor,
    session: { hostType: string; hostUserId: string; centerId: string },
    center: { id: string; managerId: string; managerAuthVersion: number },
  ) {
    if (session.hostType === "PLAYER") {
      if (actor.role !== "super_admin" && session.hostUserId !== actor.userId) {
        throw new ForbiddenException(
          "Chỉ trưởng nhóm mở kèo mới có quyền đóng hoặc hủy kèo",
        );
      }
      return;
    }
    assertCenterManager(actor, center);
  }

  private presentSessionSummary(
    session: {
      id: string;
      hostType: string;
      hostUserId: string;
      hostDisplayName: string;
      centerId: string;
      center: { name: string; address: string };
      courtNames: string[];
      startsAt: Date;
      endsAt: Date;
      title: string;
      skillLevel: string;
      maxPlayers: number;
      reservedSpots: number;
      feeMale: number;
      feeFemale: number;
      paymentMode: string;
      freeCancelBeforeHours: number;
      status: string;
      createdAt: Date;
      participants: Array<{
        id: string;
        userId: string;
        status: string;
        paymentStatus: string;
        spotsCount: number;
        totalFee: number;
        paymentExpiresAt: Date | null;
      }>;
    },
    actor: Actor | undefined,
    hostReputation?: UserReputationSummary,
  ) {
    const myParticipant = actor
      ? session.participants.find(
          (p) =>
            p.userId === actor.userId &&
            (ACTIVE_PARTICIPANT_STATUSES as readonly string[]).includes(
              p.status,
            ),
        ) ?? null
      : null;

    return {
      id: session.id,
      hostType: session.hostType,
      hostUserId: session.hostUserId,
      hostDisplayName: session.hostDisplayName,
      hostReputation:
        hostReputation ?? this.emptyReputation(session.hostUserId),
      centerId: session.centerId,
      centerName: session.center.name,
      centerAddress: session.center.address,
      courtNames: session.courtNames,
      startsAt: session.startsAt.toISOString(),
      endsAt: session.endsAt.toISOString(),
      title: session.title,
      skillLevel: session.skillLevel,
      maxPlayers: session.maxPlayers,
      reservedSpots: session.reservedSpots,
      availableSpots: Math.max(0, session.maxPlayers - session.reservedSpots),
      feeMale: session.feeMale,
      feeFemale: session.feeFemale,
      paymentMode: session.paymentMode,
      freeCancelBeforeHours: session.freeCancelBeforeHours,
      status: session.status,
      participantCount: session.participants.filter(
        (p) =>
          (ACTIVE_PARTICIPANT_STATUSES as readonly string[]).includes(
            p.status,
          ),
      ).length,
      myParticipant: myParticipant
        ? {
            id: myParticipant.id,
            status: myParticipant.status,
            paymentStatus: myParticipant.paymentStatus,
            spotsCount: myParticipant.spotsCount,
            totalFee: myParticipant.totalFee,
            paymentExpiresAt:
              myParticipant.paymentExpiresAt?.toISOString() ?? null,
          }
        : null,
      createdAt: session.createdAt.toISOString(),
    };
  }
}
