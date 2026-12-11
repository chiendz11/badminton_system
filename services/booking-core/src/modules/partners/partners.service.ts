import { randomUUID } from "node:crypto";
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
import { computeSubscriptionWindow } from "../../common/domain/subscription";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { OutboxService } from "../../infrastructure/outbox/outbox.service";
import { CENTER_INCLUDE } from "../centers/center.select";
import { IdentityClientService } from "../internal/identity-client.service";
import {
  ApprovePartnerApplicationDto,
  CreateBranchApplicationDto,
  CreatePartnerApplicationDto,
  PartnerApplicationListDto,
  RejectPartnerApplicationDto,
} from "./dto/partner-application.dto";

@Injectable()
export class PartnersService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(IdentityClientService)
    private readonly identityClient: IdentityClientService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  async submitApplication(data: CreatePartnerApplicationDto) {
    const application = await this.prisma.partnerApplication.create({
      data: {
        type: "NEW_PARTNER",
        status: "PENDING_REVIEW",
        applicantName: data.applicantName.trim(),
        applicantEmail: data.applicantEmail.trim().toLowerCase(),
        applicantPhone: data.applicantPhone.trim(),
        centerName: data.centerName.trim(),
        address: data.address.trim(),
        totalCourts: data.totalCourts,
        documentFileIds: (data.documentFileIds ?? [])
          .map((item) => item.trim())
          .filter(Boolean),
        requestedPlanCode: data.requestedPlanCode?.trim() || null,
        notes: data.notes?.trim() ?? "",
      },
    });
    this.telemetry.event("partner_application_submitted", {
      applicationId: application.id,
      type: application.type,
    });
    return application;
  }

  async submitBranchApplication(actor: Actor, data: CreateBranchApplicationDto) {
    if (actor.role !== "center_manager") {
      throw new ForbiddenException(
        "Chỉ Quản lý cơ sở hiện tại được gửi yêu cầu mở thêm chi nhánh",
      );
    }
    const application = await this.prisma.partnerApplication.create({
      data: {
        type: "ADD_BRANCH",
        status: "PENDING_REVIEW",
        applicantUserId: actor.userId,
        applicantName: (data.applicantName || actor.name || "Quản lý cơ sở").trim(),
        applicantEmail: (data.applicantEmail || "").trim().toLowerCase(),
        applicantPhone: data.applicantPhone.trim(),
        centerName: data.centerName.trim(),
        address: data.address.trim(),
        totalCourts: data.totalCourts,
        documentFileIds: (data.documentFileIds ?? [])
          .map((item) => item.trim())
          .filter(Boolean),
        requestedPlanCode: data.requestedPlanCode?.trim() || null,
        notes: data.notes?.trim() ?? "",
      },
    });
    this.telemetry.event("partner_branch_application_submitted", {
      applicationId: application.id,
      applicantUserId: actor.userId,
    });
    return application;
  }

  async listMine(actor: Actor) {
    if (actor.role !== "center_manager" && actor.role !== "super_admin") {
      throw new ForbiddenException(
        "Chỉ Quản lý cơ sở hoặc Super Admin được xem hồ sơ đối tác",
      );
    }
    const items = await this.prisma.partnerApplication.findMany({
      where:
        actor.role === "super_admin" ? {} : { applicantUserId: actor.userId },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 50,
    });
    return { items };
  }

  async listAll(actor: Actor, query: PartnerApplicationListDto) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException(
        "Chỉ Super Admin được xem danh sách hồ sơ đăng ký đối tác",
      );
    }
    const where: Prisma.PartnerApplicationWhereInput = {
      ...(query.status ? { status: query.status } : {}),
      ...(query.type ? { type: query.type } : {}),
      ...(query.search
        ? {
            OR: [
              { applicantName: { contains: query.search, mode: "insensitive" } },
              {
                applicantEmail: { contains: query.search, mode: "insensitive" },
              },
              { centerName: { contains: query.search, mode: "insensitive" } },
              {
                applicantPhone: { contains: query.search, mode: "insensitive" },
              },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.partnerApplication.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.partnerApplication.count({ where }),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }

  private async resolvePlanForApproval(
    requestedCode?: string | null,
    appRequestedCode?: string | null,
  ) {
    const code = requestedCode?.trim() || appRequestedCode?.trim();
    if (code) {
      const explicit = await this.prisma.subscriptionPlan.findFirst({
        where: { code, isActive: true },
      });
      if (!explicit) {
        throw new BadRequestException(
          `Không tìm thấy gói dịch vụ đang hoạt động với mã ${code}`,
        );
      }
      return explicit;
    }
    const fallback = await this.prisma.subscriptionPlan.findFirst({
      where: { isActive: true },
      orderBy: [{ priceVnd: "asc" }, { durationDays: "asc" }],
    });
    if (!fallback) {
      throw new BadRequestException(
        "Hệ thống chưa có gói dịch vụ SaaS nào đang hoạt động",
      );
    }
    return fallback;
  }

  async approve(
    actor: Actor,
    id: string,
    data: ApprovePartnerApplicationDto,
    authorization: string | undefined,
    requestId?: string,
  ) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException("Chỉ Super Admin được duyệt hồ sơ đối tác");
    }
    const application = await this.prisma.partnerApplication.findUnique({
      where: { id },
    });
    if (!application) {
      throw new NotFoundException("Không tìm thấy hồ sơ đăng ký đối tác");
    }
    if (application.status !== "PENDING_REVIEW") {
      throw new ConflictException(
        "Hồ sơ đối tác này đã được xử lý trước đó",
      );
    }

    const plan = await this.resolvePlanForApproval(
      data.planCode,
      application.requestedPlanCode,
    );
    const centerId = randomUUID();

    let managerId: string;
    let managerAuthVersion: number;
    let credentials: {
      userId: string;
      email: string;
      temporaryPassword: string | null;
      mustChangePassword: boolean;
    } | null = null;

    if (application.type === "NEW_PARTNER") {
      const provisioned = await this.identityClient.provisionPartnerManager(
        authorization,
        {
          email: application.applicantEmail,
          name: application.applicantName,
          phone: application.applicantPhone,
          centerId,
        },
        requestId,
      );
      managerId = provisioned.user.userId;
      managerAuthVersion = provisioned.user.authVersion;
      credentials = {
        userId: provisioned.user.userId,
        email: provisioned.user.email,
        temporaryPassword: provisioned.temporaryPassword,
        mustChangePassword: Boolean(provisioned.user.mustChangePassword),
      };
    } else {
      if (!application.applicantUserId) {
        throw new BadRequestException(
          "Hồ sơ mở thêm chi nhánh thiếu thông tin tài khoản quản lý",
        );
      }
      await this.identityClient.assignCenterManager(
        authorization,
        {
          userId: application.applicantUserId,
          centerId,
          active: true,
        },
        requestId,
      );
      const account = await this.identityClient.account(
        application.applicantUserId,
      );
      managerId = application.applicantUserId;
      managerAuthVersion = account.authVersion;
    }

    const now = this.clock.now();
    const initialStatus =
      data.initialStatus ??
      (plan.billingCycle === "TRIAL" ? "TRIAL" : "PENDING_PAYMENT");
    const trialDays = data.trialDays ?? plan.durationDays;
    const window =
      initialStatus === "TRIAL"
        ? computeSubscriptionWindow(now, trialDays)
        : { startsAt: now, endsAt: now, graceEndsAt: now };

    const saved = await this.prisma.$transaction(async (tx) => {
      const current = await tx.partnerApplication.findUnique({
        where: { id },
      });
      if (!current || current.status !== "PENDING_REVIEW") {
        throw new ConflictException(
          "Hồ sơ đối tác này đã được xử lý trước đó",
        );
      }

      const center = await tx.center.create({
        data: {
          id: centerId,
          managerId,
          managerAuthVersion,
          name: application.centerName,
          address: application.address,
          phone: application.applicantPhone,
          description: "Cơ sở đối tác mới trên ĐẶT SÂN 247",
          facilities: [],
          isActive: false,
          openMinute: 300,
          closeMinute: 1440,
          pricing: {
            create: [
              {
                dayType: "WEEKDAY",
                startMinute: 300,
                endMinute: 1440,
                pricePerHour: 100_000,
              },
              {
                dayType: "WEEKEND",
                startMinute: 300,
                endMinute: 1440,
                pricePerHour: 120_000,
              },
            ],
          },
          courts: {
            create: Array.from(
              { length: application.totalCourts },
              (_, index) => ({
                name: `Sân ${index + 1}`,
              }),
            ),
          },
        },
        include: CENTER_INCLUDE,
      });

      const subscription = await tx.centerSubscription.create({
        data: {
          centerId: center.id,
          planId: plan.id,
          status: initialStatus,
          startsAt: window.startsAt,
          endsAt: window.endsAt,
          graceEndsAt: window.graceEndsAt,
        },
        include: { plan: true },
      });

      const updatedApplication = await tx.partnerApplication.update({
        where: { id },
        data: {
          status: "APPROVED",
          createdCenterId: center.id,
          provisionedUserId: managerId,
          reviewedBy: actor.userId,
          reviewNote: data.reviewNote?.trim() || null,
          reviewedAt: now,
        },
      });

      await tx.bookingAuditLog.create({
        data: {
          centerId: center.id,
          action: "PARTNER_APPLICATION_APPROVED",
          actorUserId: actor.userId,
          actorRole: actor.role,
          reason: data.reviewNote?.trim() || null,
          metadata: {
            applicationId: id,
            type: application.type,
            planCode: plan.code,
            initialStatus,
            managerId,
          },
        },
      });

      await this.outbox.recordCenterAssigned(tx, {
        centerId: center.id,
        centerName: center.name,
        managerId,
        isActive: false,
      });

      return {
        application: updatedApplication,
        center,
        subscription,
      };
    });

    this.telemetry.event("partner_application_approved", {
      applicationId: id,
      centerId: saved.center.id,
      managerId,
      initialStatus,
    });

    return {
      ...saved,
      credentials,
    };
  }

  async reject(actor: Actor, id: string, data: RejectPartnerApplicationDto) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException("Chỉ Super Admin được từ chối hồ sơ đối tác");
    }
    const existing = await this.prisma.partnerApplication.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException("Không tìm thấy hồ sơ đăng ký đối tác");
    }
    if (existing.status !== "PENDING_REVIEW") {
      throw new ConflictException(
        "Hồ sơ đối tác này đã được xử lý trước đó",
      );
    }
    const updated = await this.prisma.partnerApplication.update({
      where: { id },
      data: {
        status: "REJECTED",
        reviewedBy: actor.userId,
        reviewNote: data.reviewNote.trim(),
        reviewedAt: this.clock.now(),
      },
    });
    this.telemetry.event("partner_application_rejected", {
      applicationId: id,
      actorId: actor.userId,
    });
    return updated;
  }
}
