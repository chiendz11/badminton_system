import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  assertCenterManager,
  assertCenterStaffOrManager,
} from "../../common/auth/center-access";
import { calendarDate, slotTime } from "../../common/domain/calendar";
import { BookingTransactions } from "../../infrastructure/database/booking-transactions.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { CentersService } from "../centers/centers.service";
import { CreateCourtBlockDto } from "./dto/court-block.dto";

@Injectable()
export class CourtBlocksService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingTransactions)
    private readonly transactions: BookingTransactions,
    @Inject(CentersService) private readonly centers: CentersService,
  ) {}

  async list(actor: Actor, centerId: string, date?: string) {
    const center = await this.centers.center(centerId);
    assertCenterStaffOrManager(actor, center);
    if (date) calendarDate(date);
    const items = await this.prisma.courtBlock.findMany({
      where: {
        centerId,
        cancelledAt: null,
        ...(date
          ? {
              startsAt: { lt: slotTime(date, 1440) },
              endsAt: { gt: slotTime(date, 0) },
            }
          : {}),
      },
      include: { court: { select: { name: true } } },
      orderBy: [{ startsAt: "asc" }],
    });
    return {
      items: items.map((block) => ({
        id: block.id,
        centerId: block.centerId,
        courtId: block.courtId,
        courtName: block.court.name,
        type: block.type,
        startsAt: block.startsAt.toISOString(),
        endsAt: block.endsAt.toISOString(),
        reason: block.reason,
        createdBy: block.createdBy,
        createdAt: block.createdAt.toISOString(),
      })),
    };
  }

  async create(actor: Actor, centerId: string, data: CreateCourtBlockDto) {
    calendarDate(data.date);
    if (
      data.startMinute % 60 !== 0 ||
      data.endMinute % 60 !== 0 ||
      data.endMinute <= data.startMinute
    ) {
      throw new BadRequestException(
        "Khung giờ khóa sân phải là bội số của 60 phút và giờ kết thúc lớn hơn giờ bắt đầu",
      );
    }
    const startsAt = slotTime(data.date, data.startMinute);
    const endsAt = slotTime(data.date, data.endMinute);

    return this.transactions.run("court_block_create", async (tx) => {
      await this.transactions.lock(tx, centerId);
      const center = await this.centers.getInTransaction(tx, centerId);
      assertCenterManager(actor, center);
      await this.transactions.releaseExpired(tx, centerId);

      if (
        data.startMinute < center.openMinute ||
        data.endMinute > center.closeMinute
      ) {
        throw new BadRequestException(
          "Khung giờ khóa nằm ngoài giờ hoạt động của cụm sân",
        );
      }

      const validCourts = new Set(
        center.courts.filter((c) => c.isActive).map((c) => c.id),
      );
      for (const courtId of data.courtIds) {
        if (!validCourts.has(courtId)) {
          throw new BadRequestException("Sân không thuộc cụm sân hoặc đã ngưng hoạt động");
        }
      }

      const slotOverlaps = await tx.slotAllocation.count({
        where: {
          courtId: { in: data.courtIds },
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        },
      });
      if (slotOverlaps > 0) {
        throw new ConflictException(
          "Không thể khóa sân vì đang có khách giữ chỗ hoặc đã đặt trong khung giờ này",
        );
      }

      const blockOverlaps = await tx.courtBlock.count({
        where: {
          courtId: { in: data.courtIds },
          cancelledAt: null,
          startsAt: { lt: endsAt },
          endsAt: { gt: startsAt },
        },
      });
      if (blockOverlaps > 0) {
        throw new ConflictException(
          "Sân đã được khóa bảo trì/sự kiện trong khung giờ này",
        );
      }

      const created = await Promise.all(
        data.courtIds.map((courtId) =>
          tx.courtBlock.create({
            data: {
              centerId,
              courtId,
              type: data.type,
              startsAt,
              endsAt,
              reason: data.reason.trim(),
              createdBy: actor.userId,
            },
            include: { court: { select: { name: true } } },
          }),
        ),
      );

      await tx.bookingAuditLog.create({
        data: {
          centerId,
          action: "COURT_BLOCK_CREATED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          reason: data.reason.trim(),
          metadata: {
            type: data.type,
            date: data.date,
            startMinute: data.startMinute,
            endMinute: data.endMinute,
            courtIds: data.courtIds,
          },
        },
      });

      return {
        items: created.map((block) => ({
          id: block.id,
          centerId: block.centerId,
          courtId: block.courtId,
          courtName: block.court.name,
          type: block.type,
          startsAt: block.startsAt.toISOString(),
          endsAt: block.endsAt.toISOString(),
          reason: block.reason,
          createdBy: block.createdBy,
          createdAt: block.createdAt.toISOString(),
        })),
      };
    });
  }

  async cancel(actor: Actor, centerId: string, blockId: string) {
    return this.transactions.run("court_block_cancel", async (tx) => {
      await this.transactions.lock(tx, centerId);
      const center = await this.centers.getInTransaction(tx, centerId);
      assertCenterManager(actor, center);
      const block = await tx.courtBlock.findUnique({
        where: { id: blockId },
      });
      if (!block || block.centerId !== centerId || block.cancelledAt !== null) {
        throw new NotFoundException("Không tìm thấy lịch khóa sân đang hiệu lực");
      }
      const updated = await tx.courtBlock.update({
        where: { id: blockId },
        data: { cancelledAt: new Date() },
      });
      await tx.bookingAuditLog.create({
        data: {
          centerId,
          action: "COURT_BLOCK_CANCELLED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          metadata: { blockId, courtId: block.courtId },
        },
      });
      return {
        id: updated.id,
        cancelledAt: updated.cancelledAt?.toISOString() ?? null,
      };
    });
  }
}
