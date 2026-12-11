import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../../../generated/client";
import { vietnamDate } from "../../common/domain/calendar";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import {
  CreateAdCampaignDto,
  ListActiveAdsDto,
  ListAdsDto,
  UpdateAdCampaignDto,
} from "./dto/ad-campaign.dto";

@Injectable()
export class AdsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  async listActive(query: ListActiveAdsDto) {
    const now = this.clock.now();
    const items = await this.prisma.adCampaign.findMany({
      where: {
        isActive: true,
        paymentStatus: "PAID",
        startsAt: { lte: now },
        endsAt: { gt: now },
        ...(query.placement ? { placement: query.placement } : {}),
      },
      include: {
        center: { select: { id: true, name: true, address: true } },
      },
      orderBy: [{ startsAt: "desc" }, { id: "asc" }],
      take: 20,
    });
    return { items };
  }

  async listAll(actor: Actor, query: ListAdsDto) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException(
        "Chỉ Super Admin được quản lý chiến dịch PR/Quảng cáo",
      );
    }
    const where: Prisma.AdCampaignWhereInput = {
      ...(query.paymentStatus ? { paymentStatus: query.paymentStatus } : {}),
      ...(query.placement ? { placement: query.placement } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.adCampaign.findMany({
        where,
        include: {
          center: { select: { id: true, name: true } },
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.adCampaign.count({ where }),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }

  async create(actor: Actor, data: CreateAdCampaignDto) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException(
        "Chỉ Super Admin được tạo chiến dịch PR/Quảng cáo",
      );
    }
    const startsAt = new Date(data.startsAt);
    const endsAt = new Date(data.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
      throw new BadRequestException("Thời gian bắt đầu/kết thúc không hợp lệ");
    }
    if (endsAt <= startsAt) {
      throw new BadRequestException(
        "Thời gian kết thúc chiến dịch PR phải sau thời gian bắt đầu",
      );
    }
    if (data.centerId) {
      const center = await this.prisma.center.findUnique({
        where: { id: data.centerId },
        select: { id: true },
      });
      if (!center) {
        throw new NotFoundException("Không tìm thấy cụm sân liên kết");
      }
    }

    const paymentStatus = data.paymentStatus ?? "PENDING";
    const now = this.clock.now();
    const campaign = await this.prisma.adCampaign.create({
      data: {
        partnerName: data.partnerName.trim(),
        partnerContact: data.partnerContact?.trim() ?? "",
        centerId: data.centerId ?? null,
        contentNewsId: data.contentNewsId?.trim() || null,
        title: data.title.trim(),
        summary: data.summary?.trim() ?? "",
        imageUrl: data.imageUrl?.trim() || null,
        targetUrl: data.targetUrl?.trim() || null,
        placement: data.placement ?? "HOME_BANNER",
        startsAt,
        endsAt,
        feeAmount: data.feeAmount,
        paymentStatus,
        paidAt: paymentStatus === "PAID" ? now : null,
        isActive: data.isActive ?? true,
        createdBy: actor.userId,
      },
    });
    this.telemetry.event("ad_campaign_created", {
      campaignId: campaign.id,
      placement: campaign.placement,
      paymentStatus,
    });
    return campaign;
  }

  async update(actor: Actor, id: string, data: UpdateAdCampaignDto) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException(
        "Chỉ Super Admin được cập nhật chiến dịch PR/Quảng cáo",
      );
    }
    const existing = await this.prisma.adCampaign.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException("Không tìm thấy chiến dịch PR/Quảng cáo");
    }

    const nextStarts = data.startsAt ? new Date(data.startsAt) : existing.startsAt;
    const nextEnds = data.endsAt ? new Date(data.endsAt) : existing.endsAt;
    if (nextEnds <= nextStarts) {
      throw new BadRequestException(
        "Thời gian kết thúc phải sau thời gian bắt đầu",
      );
    }

    const paidAtPatch =
      data.paymentStatus === "PAID" && existing.paymentStatus !== "PAID"
        ? { paidAt: this.clock.now() }
        : data.paymentStatus && data.paymentStatus !== "PAID"
          ? { paidAt: null }
          : {};

    return this.prisma.adCampaign.update({
      where: { id },
      data: {
        ...(data.title !== undefined ? { title: data.title.trim() } : {}),
        ...(data.summary !== undefined ? { summary: data.summary.trim() } : {}),
        ...(data.imageUrl !== undefined
          ? { imageUrl: data.imageUrl.trim() || null }
          : {}),
        ...(data.targetUrl !== undefined
          ? { targetUrl: data.targetUrl.trim() || null }
          : {}),
        ...(data.startsAt !== undefined ? { startsAt: nextStarts } : {}),
        ...(data.endsAt !== undefined ? { endsAt: nextEnds } : {}),
        ...(data.feeAmount !== undefined ? { feeAmount: data.feeAmount } : {}),
        ...(data.paymentStatus !== undefined
          ? { paymentStatus: data.paymentStatus }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        ...paidAtPatch,
      },
    });
  }

  async getB2bRevenue(actor: Actor) {
    if (actor.role !== "super_admin") {
      throw new ForbiddenException(
        "Chỉ Super Admin được xem báo cáo doanh thu B2B",
      );
    }

    const [paidInvoices, paidCampaigns, activeSubscriptionsCount] =
      await Promise.all([
        this.prisma.subscriptionInvoice.findMany({
          where: { status: "PAID" },
          include: {
            center: { select: { name: true } },
            plan: { select: { name: true, code: true } },
          },
          orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
          take: 500,
        }),
        this.prisma.adCampaign.findMany({
          where: { paymentStatus: "PAID" },
          orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
          take: 500,
        }),
        this.prisma.centerSubscription.count({
          where: { status: { in: ["TRIAL", "ACTIVE"] } },
        }),
      ]);

    const monthlyMap = new Map<
      string,
      {
        month: string;
        subscriptionRevenueVnd: number;
        adCampaignRevenueVnd: number;
        totalRevenueVnd: number;
      }
    >();

    const touchMonth = (dt: Date) => {
      const month = vietnamDate(dt).slice(0, 7);
      let entry = monthlyMap.get(month);
      if (!entry) {
        entry = {
          month,
          subscriptionRevenueVnd: 0,
          adCampaignRevenueVnd: 0,
          totalRevenueVnd: 0,
        };
        monthlyMap.set(month, entry);
      }
      return entry;
    };

    let subscriptionRevenueVnd = 0;
    for (const inv of paidInvoices) {
      subscriptionRevenueVnd += inv.amount;
      const m = touchMonth(inv.paidAt ?? inv.createdAt);
      m.subscriptionRevenueVnd += inv.amount;
      m.totalRevenueVnd += inv.amount;
    }

    let adCampaignRevenueVnd = 0;
    for (const camp of paidCampaigns) {
      adCampaignRevenueVnd += camp.feeAmount;
      const m = touchMonth(camp.paidAt ?? camp.createdAt);
      m.adCampaignRevenueVnd += camp.feeAmount;
      m.totalRevenueVnd += camp.feeAmount;
    }

    const monthlyBreakdown = Array.from(monthlyMap.values()).sort((a, b) =>
      b.month.localeCompare(a.month),
    );

    const recentTransactions = [
      ...paidInvoices.map((inv) => ({
        id: inv.id,
        source: "SUBSCRIPTION" as const,
        label: `${inv.center?.name || inv.centerId} — ${inv.plan?.name || inv.planId}`,
        amount: inv.amount,
        occurredAt: (inv.paidAt ?? inv.createdAt).toISOString(),
      })),
      ...paidCampaigns.map((camp) => ({
        id: camp.id,
        source: "AD_CAMPAIGN" as const,
        label: `PR: ${camp.title} (${camp.partnerName})`,
        amount: camp.feeAmount,
        occurredAt: (camp.paidAt ?? camp.createdAt).toISOString(),
      })),
    ]
      .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
      .slice(0, 25);

    return {
      summary: {
        subscriptionRevenueVnd,
        adCampaignRevenueVnd,
        totalB2bRevenueVnd: subscriptionRevenueVnd + adCampaignRevenueVnd,
        paidInvoicesCount: paidInvoices.length,
        paidCampaignsCount: paidCampaigns.length,
        activeSubscriptionsCount,
      },
      monthlyBreakdown,
      recentTransactions,
    };
  }
}
