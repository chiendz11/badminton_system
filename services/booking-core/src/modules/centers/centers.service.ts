import type { Actor } from "@badminton/auth-contracts";
import type { PricingBand } from "@badminton/booking-contracts";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../../../generated/client";
import { assertCenterManager } from "../../common/auth/center-access";
import { encryptCenterSecret } from "../../common/domain/center-payment";
import { canPublishCenter } from "../../common/domain/subscription";
import { validateBands } from "../../common/domain/pricing";
import { ListDto } from "../../common/http/list.dto";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import { Tx } from "../../infrastructure/database/booking-records";
import { BookingTransactions } from "../../infrastructure/database/booking-transactions.service";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { OutboxService } from "../../infrastructure/outbox/outbox.service";
import { IdentityClientService } from "../internal/identity-client.service";
import { CENTER_INCLUDE } from "./center.select";
import { UpsertCenterPaymentConfigDto } from "./dto/center-payment-config.dto";
import { CenterDto, UpdateCenterDto } from "./dto/center.dto";
@Injectable()
export class CentersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(BookingTransactions)
    private readonly transactions: BookingTransactions,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(IdentityClientService)
    private readonly identityClient: IdentityClientService,
  ) {}
  async getInTransaction(tx: Tx, id: string) {
    const center = await tx.center.findUnique({
      where: { id },
      include: CENTER_INCLUDE,
    });
    if (!center) throw new NotFoundException("Không tìm thấy trung tâm");
    return center;
  }
  async listCenters(query: ListDto, actor?: Actor) {
    if (query.managed === "true" && (!actor || actor.role === "user"))
      throw new ForbiddenException("Cần đăng nhập để xem trung tâm quản lý");
    const where: Prisma.CenterWhereInput = {
      ...(query.managed === "true"
        ? actor?.role === "super_admin"
          ? {}
          : actor?.role === "staff"
            ? { id: actor.centerId ?? "00000000-0000-0000-0000-000000000000" }
            : {
                managerId: actor?.userId,
                managerAuthVersion: actor?.authVersion ?? 0,
              }
        : { isActive: true }),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search, mode: "insensitive" } },
              { address: { contains: query.search, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.center.findMany({
        where,
        include: CENTER_INCLUDE,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.center.count({ where }),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }
  async center(id: string) {
    return this.getInTransaction(this.prisma, id);
  }
  async createCenter(actor: Actor, data: CenterDto) {
    if (actor.role !== "super_admin")
      throw new ForbiddenException("Chỉ admin hệ thống được tạo trung tâm");
    const { pricePerHour, totalCourts, pricingBands, ...fields } = data;
    const bands: PricingBand[] =
      pricingBands ??
      ["WEEKDAY", "WEEKEND"].map((dayType) => ({
        dayType: dayType as PricingBand["dayType"],
        startMinute: data.openMinute,
        endMinute: data.closeMinute,
        pricePerHour,
      }));
    validateBands(bands, data.openMinute, data.closeMinute);
    const manager = await this.identityClient.assertManageableUser(
      data.managerId,
    );
    const center = await this.prisma.$transaction(async (tx) => {
      const created = await tx.center.create({
        data: {
          ...fields,
          managerAuthVersion: manager.authVersion,
          pricing: { create: bands },
          courts: {
            create: Array.from({ length: totalCourts }, (_, index) => ({
              name: `Sân ${index + 1}`,
            })),
          },
        },
        include: CENTER_INCLUDE,
      });
      await this.outbox.recordCenterAssigned(tx, {
        centerId: created.id,
        centerName: created.name,
        managerId: created.managerId,
        isActive: created.isActive,
      });
      return created;
    });
    this.telemetry.event("center_created", {
      centerId: center.id,
      actorId: actor.userId,
    });
    return center;
  }
  async updateCenter(actor: Actor, id: string, data: UpdateCenterDto) {
    const assignedManager =
      data.managerId !== undefined && actor.role === "super_admin"
        ? await this.identityClient.assertManageableUser(data.managerId)
        : undefined;
    const result = await this.transactions.run("center_update", async (tx) => {
      await this.transactions.lock(tx, id);
      const center = await this.getInTransaction(tx, id);
      assertCenterManager(actor, center);
      await this.transactions.releaseExpired(tx, id);
      if (
        data.isActive === false &&
        (await tx.slotAllocation.count({
          where: { court: { centerId: id }, endsAt: { gt: this.clock.now() } },
        }))
      )
        throw new ConflictException(
          "Trung tâm còn lịch giữ chỗ hoặc booking tương lai",
        );
      const { totalCourts, pricingBands, managerId, ...fields } = data;
      if (managerId !== undefined && actor.role !== "super_admin")
        throw new ForbiddenException(
          "Chỉ admin hệ thống được phân công quản lý",
        );
      if (
        data.slotGranularity !== undefined &&
        data.slotGranularity !== center.slotGranularity &&
        (await tx.slotAllocation.count({
          where: { court: { centerId: id }, endsAt: { gt: this.clock.now() } },
        }))
      )
        throw new ConflictException(
          "Không thể đổi bước nhảy khung giờ khi trung tâm còn lịch giữ chỗ hoặc booking tương lai",
        );
      if (pricingBands)
        validateBands(pricingBands, center.openMinute, center.closeMinute);
      if (totalCourts !== undefined) {
        const active = center.courts
          .filter((c) => c.isActive)
          .sort((a, b) =>
            a.name.localeCompare(b.name, "vi", { numeric: true }),
          );
        if (totalCourts < active.length) {
          const closing = active.slice(totalCourts).map((c) => c.id);
          if (
            await tx.slotAllocation.count({
              where: {
                courtId: { in: closing },
                endsAt: { gt: this.clock.now() },
              },
            })
          )
            throw new ConflictException(
              "Không thể giảm số sân đang có lịch tương lai",
            );
          await tx.court.updateMany({
            where: { id: { in: closing } },
            data: { isActive: false },
          });
        } else if (totalCourts > active.length) {
          let remaining = totalCourts - active.length;
          const inactive = center.courts
            .filter((c) => !c.isActive)
            .slice(0, remaining);
          await tx.court.updateMany({
            where: { id: { in: inactive.map((c) => c.id) } },
            data: { isActive: true },
          });
          remaining -= inactive.length;
          const names = new Set(center.courts.map((c) => c.name));
          for (let number = 1; remaining > 0; number++) {
            const name = `Sân ${number}`;
            if (!names.has(name)) {
              await tx.court.create({ data: { centerId: id, name } });
              names.add(name);
              remaining--;
            }
          }
        }
      }
      const updated = await tx.center.update({
        where: { id },
        data: {
          ...fields,
          ...(assignedManager
            ? { managerId, managerAuthVersion: assignedManager.authVersion }
            : {}),
          ...(pricingBands
            ? { pricing: { deleteMany: {}, create: pricingBands } }
            : {}),
        },
        include: CENTER_INCLUDE,
      });
      if (
        updated.managerId !== center.managerId ||
        updated.managerAuthVersion !== center.managerAuthVersion ||
        updated.isActive !== center.isActive
      ) {
        await this.outbox.recordCenterAssigned(tx, {
          centerId: updated.id,
          centerName: updated.name,
          managerId: updated.managerId,
          isActive: updated.isActive,
        });
      }
      return updated;
    });
    this.telemetry.event("center_updated", {
      centerId: id,
      actorId: actor.userId,
    });
    return result;
  }

  private sanitizePaymentConfig(
    centerId: string,
    config: {
      mode: string;
      bankBin: string;
      bankAccountNo: string;
      bankAccountName: string;
      payosClientId: string | null;
      payosApiKeyEnc: string | null;
      payosChecksumKeyEnc: string | null;
      updatedAt: Date;
    } | null,
    includePayosClientId: boolean,
  ) {
    if (!config) {
      return {
        configured: false,
        centerId,
        mode: "VIETQR_MANUAL" as const,
        bankBin: null,
        bankAccountNo: null,
        bankAccountName: null,
        hasPayosConfig: false,
        updatedAt: null,
      };
    }
    const hasPayosConfig = Boolean(
      config.payosClientId &&
        config.payosApiKeyEnc &&
        config.payosChecksumKeyEnc,
    );
    return {
      configured: true,
      centerId,
      mode: config.mode,
      bankBin: config.bankBin,
      bankAccountNo: config.bankAccountNo,
      bankAccountName: config.bankAccountName,
      hasPayosConfig,
      ...(includePayosClientId && config.payosClientId
        ? { payosClientId: config.payosClientId }
        : {}),
      updatedAt: config.updatedAt.toISOString(),
    };
  }

  async getPaymentConfig(actor: Actor, centerId: string) {
    const center = await this.prisma.center.findUnique({
      where: { id: centerId },
      select: {
        id: true,
        managerId: true,
        paymentConfig: true,
      },
    });
    if (!center) throw new NotFoundException("Không tìm thấy trung tâm");
    const canSeeClientId =
      actor.role === "super_admin" ||
      (actor.role === "center_manager" && center.managerId === actor.userId);
    return this.sanitizePaymentConfig(
      centerId,
      center.paymentConfig,
      canSeeClientId,
    );
  }

  async upsertPaymentConfig(
    actor: Actor,
    centerId: string,
    data: UpsertCenterPaymentConfigDto,
    authorization?: string,
    requestId?: string,
  ) {
    if (authorization !== undefined || data.currentPassword !== undefined) {
      const existingPrecheck = await this.prisma.centerPaymentConfig.findUnique(
        {
          where: { centerId },
          select: { id: true },
        },
      );
      if (existingPrecheck || data.currentPassword !== undefined) {
        if (!data.currentPassword) {
          throw new BadRequestException(
            "Vui lòng nhập mật khẩu hiện tại để xác nhận thay đổi tài khoản nhận tiền / PayOS",
          );
        }
        await this.identityClient.verifyPassword(
          authorization,
          data.currentPassword,
          requestId,
        );
      }
    }

    const saved = await this.transactions.run("payment_config_upsert", async (tx) => {
      await this.transactions.lock(tx, centerId);
      const center = await this.getInTransaction(tx, centerId);
      assertCenterManager(actor, center);
      const existing = await tx.centerPaymentConfig.findUnique({
        where: { centerId },
      });

      const nextClientId =
        data.payosClientId?.trim() ?? existing?.payosClientId ?? null;
      const nextApiKeyEnc = data.payosApiKey
        ? encryptCenterSecret(data.payosApiKey.trim())
        : existing?.payosApiKeyEnc ?? null;
      const nextChecksumKeyEnc = data.payosChecksumKey
        ? encryptCenterSecret(data.payosChecksumKey.trim())
        : existing?.payosChecksumKeyEnc ?? null;

      if (
        data.mode === "PAYOS_AUTO" &&
        (!nextClientId || !nextApiKeyEnc || !nextChecksumKeyEnc)
      ) {
        throw new BadRequestException(
          "Chế độ PAYOS_AUTO yêu cầu đầy đủ Client ID, API Key và Checksum Key của cụm sân",
        );
      }

      const config = await tx.centerPaymentConfig.upsert({
        where: { centerId },
        create: {
          centerId,
          mode: data.mode,
          bankBin: data.bankBin.trim(),
          bankAccountNo: data.bankAccountNo.trim(),
          bankAccountName: data.bankAccountName.trim(),
          payosClientId: nextClientId,
          payosApiKeyEnc: nextApiKeyEnc,
          payosChecksumKeyEnc: nextChecksumKeyEnc,
          updatedBy: actor.userId,
        },
        update: {
          mode: data.mode,
          bankBin: data.bankBin.trim(),
          bankAccountNo: data.bankAccountNo.trim(),
          bankAccountName: data.bankAccountName.trim(),
          payosClientId: nextClientId,
          payosApiKeyEnc: nextApiKeyEnc,
          payosChecksumKeyEnc: nextChecksumKeyEnc,
          updatedBy: actor.userId,
        },
      });

      await tx.bookingAuditLog.create({
        data: {
          centerId,
          action: "PAYMENT_CONFIG_UPDATED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          metadata: {
            mode: data.mode,
            bankBin: data.bankBin.trim(),
            bankAccountNo: data.bankAccountNo.trim(),
            reauthenticated: Boolean(data.currentPassword),
          },
        },
      });

      return config;
    });

    return this.sanitizePaymentConfig(centerId, saved, true);
  }

  async publishCenter(actor: Actor, centerId: string) {
    const result = await this.transactions.run("center_publish", async (tx) => {
      await this.transactions.lock(tx, centerId);
      const center = await tx.center.findUnique({
        where: { id: centerId },
        include: {
          ...CENTER_INCLUDE,
          paymentConfig: true,
          subscription: true,
        },
      });
      if (!center) throw new NotFoundException("Không tìm thấy trung tâm");
      assertCenterManager(actor, center);

      const readiness = canPublishCenter({
        paymentConfig: center.paymentConfig,
        subscription: center.subscription,
        now: this.clock.now(),
      });
      if (!readiness.ok) {
        throw new BadRequestException(readiness.reasons.join(". "));
      }

      const updated = await tx.center.update({
        where: { id: centerId },
        data: { isActive: true },
        include: CENTER_INCLUDE,
      });

      await tx.bookingAuditLog.create({
        data: {
          centerId,
          action: "CENTER_PUBLISHED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          metadata: { wasActive: center.isActive },
        },
      });

      await this.outbox.recordCenterAssigned(tx, {
        centerId: updated.id,
        centerName: updated.name,
        managerId: updated.managerId,
        isActive: updated.isActive,
      });

      return updated;
    });

    this.telemetry.event("center_published", {
      centerId,
      actorId: actor.userId,
    });
    return { ...result, published: true };
  }
}
