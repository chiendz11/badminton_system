import type { Actor } from "@badminton/auth-contracts";
import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../../../generated/client";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { OutboxService } from "../../infrastructure/outbox/outbox.service";
import {
  CreateDisputeDto,
  ListDisputesDto,
  ResolveDisputeDto,
} from "./dto/dispute.dto";

@Injectable()
export class DisputesService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  async submit(actor: Actor, data: CreateDisputeDto) {
    let resolvedCenterId = data.centerId ?? null;
    if (data.bookingId) {
      const booking = await this.prisma.booking.findUnique({
        where: { id: data.bookingId },
        include: { reservation: { select: { centerId: true } } },
      });
      if (!booking) {
        throw new NotFoundException("Không tìm thấy đơn đặt sân liên quan");
      }
      if (
        actor.role !== "super_admin" &&
        booking.ownerUserId !== actor.userId
      ) {
        throw new ForbiddenException(
          "Chỉ chủ đơn đặt sân mới được gửi khiếu nại cho đơn này",
        );
      }
      resolvedCenterId = resolvedCenterId ?? booking.reservation.centerId;
    } else if (resolvedCenterId) {
      const center = await this.prisma.center.findUnique({
        where: { id: resolvedCenterId },
        select: { id: true },
      });
      if (!center) {
        throw new NotFoundException("Không tìm thấy trung tâm liên quan");
      }
    }

    const dispute = await this.prisma.dispute.create({
      data: {
        reporterUserId: actor.userId,
        reporterName: actor.name || "Người dùng",
        centerId: resolvedCenterId,
        bookingId: data.bookingId ?? null,
        category: data.category,
        description: data.description.trim(),
        evidenceFileIds: (data.evidenceFileIds ?? [])
          .map((item) => item.trim())
          .filter(Boolean),
        status: "OPEN",
        actionTaken: "NONE",
      },
    });
    this.telemetry.event("dispute_submitted", {
      disputeId: dispute.id,
      category: dispute.category,
      centerId: dispute.centerId,
    });
    return dispute;
  }

  async listMine(actor: Actor) {
    const items = await this.prisma.dispute.findMany({
      where: { reporterUserId: actor.userId },
      include: { center: { select: { id: true, name: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 50,
    });
    return { items };
  }

  async listAll(actor: Actor, query: ListDisputesDto) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException(
        "Chỉ Super Admin được xem danh sách khiếu nại toàn sàn",
      );
    }
    const where: Prisma.DisputeWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.category ? { category: query.category } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.dispute.findMany({
        where,
        include: { center: { select: { id: true, name: true, isActive: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.dispute.count({ where }),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }

  async resolve(actor: Actor, id: string, data: ResolveDisputeDto) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException(
        "Chỉ Super Admin được xử lý khiếu nại và áp dụng chế tài",
      );
    }

    const now = this.clock.now();
    const updated = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.dispute.findUnique({
        where: { id },
        include: {
          center: { select: { id: true, name: true, managerId: true, isActive: true } },
        },
      });
      if (!existing) {
        throw new NotFoundException("Không tìm thấy hồ sơ khiếu nại");
      }

      const next = await tx.dispute.update({
        where: { id },
        data: {
          status: data.status,
          actionTaken: data.actionTaken,
          resolutionNote: data.resolutionNote.trim(),
          resolvedBy: actor.userId,
          resolvedAt: now,
        },
      });

      if (
        data.actionTaken === "SUSPEND_CENTER" &&
        existing.centerId &&
        existing.center?.isActive
      ) {
        await tx.center.update({
          where: { id: existing.centerId },
          data: { isActive: false },
        });
        await this.outbox.recordCenterAssigned(tx, {
          centerId: existing.centerId,
          centerName: existing.center.name,
          managerId: existing.center.managerId,
          isActive: false,
        });
      }

      if (existing.centerId) {
        await tx.bookingAuditLog.create({
          data: {
            centerId: existing.centerId,
            bookingId: existing.bookingId,
            action:
              data.actionTaken === "SUSPEND_CENTER"
                ? "DISPUTE_CENTER_SUSPENDED"
                : "DISPUTE_RESOLVED",
            actorUserId: actor.userId,
            actorRole: actor.role,
            reason: data.resolutionNote.trim(),
            metadata: {
              disputeId: id,
              status: data.status,
              actionTaken: data.actionTaken,
            },
          },
        });
      }

      return next;
    });

    this.telemetry.event("dispute_resolved", {
      disputeId: id,
      status: data.status,
      actionTaken: data.actionTaken,
    });
    return updated;
  }
}
