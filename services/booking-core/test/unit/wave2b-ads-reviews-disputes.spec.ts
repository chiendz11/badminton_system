import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  UnauthorizedException,
} from "@nestjs/common";
import { OutboxService } from "../../src/infrastructure/outbox/outbox.service";
import { AdsService } from "../../src/modules/ads/ads.service";
import { CentersService } from "../../src/modules/centers/centers.service";
import { DisputesService } from "../../src/modules/disputes/disputes.service";
import { ReviewsService } from "../../src/modules/reviews/reviews.service";

const centerId = "11111111-1111-4111-8111-111111111111";
const bookingId = "22222222-2222-4222-8222-222222222222";
const reviewId = "33333333-3333-4333-8333-333333333333";
const disputeId = "44444444-4444-4444-8444-444444444444";

const now = new Date("2030-01-15T10:00:00Z");
const clock = { now: () => now } as any;
const telemetry = {
  context: { getStore: () => ({ requestId: "req-wave2b-1" }) },
  event: jest.fn(),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  metrics: {
    conflicts: { inc: jest.fn() },
    transactions: { startTimer: () => jest.fn() },
  },
} as any;

const superAdmin = {
  userId: "admin-1",
  name: "Super Admin",
  role: "super_admin" as const,
  authVersion: 0,
  loyaltyPoints: 0,
};

const managerActor = {
  userId: "mgr-1",
  name: "Quản lý Cơ sở",
  role: "center_manager" as const,
  authVersion: 0,
  loyaltyPoints: 0,
};

const userActor = {
  userId: "user-1",
  name: "Khách Chơi",
  role: "user" as const,
  authVersion: 0,
  loyaltyPoints: 0,
};

describe("Wave 2B: Ads/B2B Revenue, Post-Check-In Reviews, Disputes & QR Re-auth", () => {
  test("CentersService.upsertPaymentConfig requires password re-auth when updating existing payment config", async () => {
    const verifyPassword = jest
      .fn()
      .mockRejectedValueOnce(new UnauthorizedException("Sai mật khẩu"))
      .mockResolvedValueOnce(undefined);

    const tx = {
      centerPaymentConfig: {
        findUnique: jest.fn(async () => ({ id: "cfg-1", centerId })),
        upsert: jest.fn(async ({ create }: any) => ({
          ...create,
          updatedAt: now,
        })),
      },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
    };

    const transactions = {
      lock: jest.fn(async () => {}),
      run: async (_name: string, fn: (t: any) => any) => fn(tx),
    } as any;

    const service = new CentersService(
      {
        centerPaymentConfig: {
          findUnique: jest.fn(async () => ({ id: "cfg-1" })),
        },
      } as any,
      transactions,
      clock,
      telemetry,
      new OutboxService(telemetry),
      { verifyPassword } as any,
    );
    jest.spyOn(service, "getInTransaction").mockResolvedValue({
      id: centerId,
      managerId: "mgr-1",
      managerAuthVersion: 0,
    } as any);

    await expect(
      service.upsertPaymentConfig(
        managerActor,
        centerId,
        {
          mode: "VIETQR_MANUAL",
          bankBin: "970415",
          bankAccountNo: "123456",
          bankAccountName: "CHU SAN",
        },
        "Bearer mgr-jwt",
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.upsertPaymentConfig(
        managerActor,
        centerId,
        {
          mode: "VIETQR_MANUAL",
          bankBin: "970415",
          bankAccountNo: "123456",
          bankAccountName: "CHU SAN",
          currentPassword: "wrong-password",
        },
        "Bearer mgr-jwt",
      ),
    ).rejects.toThrow(UnauthorizedException);

    const updated = await service.upsertPaymentConfig(
      managerActor,
      centerId,
      {
        mode: "VIETQR_MANUAL",
        bankBin: "970415",
        bankAccountNo: "999888",
        bankAccountName: "CHU SAN MOI",
        currentPassword: "correct-password",
      },
      "Bearer mgr-jwt",
    );
    expect(updated.bankAccountNo).toBe("999888");
    expect(verifyPassword).toHaveBeenCalledTimes(2);
  });

  test("AdsService enforces active campaign date window & aggregates B2B SaaS + PR revenue", async () => {
    const prisma = {
      adCampaign: {
        findMany: jest
          .fn()
          .mockResolvedValueOnce([{ id: "ad-active", title: "Giải Cầu Giấy" }])
          .mockResolvedValueOnce([
            {
              id: "ad-1",
              partnerName: "Victor",
              title: "Giải Victor",
              feeAmount: 2_000_000,
              paidAt: new Date("2030-01-12T00:00:00Z"),
              createdAt: now,
            },
          ]),
      },
      subscriptionInvoice: {
        findMany: jest.fn(async () => [
          {
            id: "inv-1",
            centerId,
            planId: "plan-1",
            amount: 500_000,
            paidAt: new Date("2030-01-10T00:00:00Z"),
            createdAt: now,
            center: { name: "Sân A" },
            plan: { name: "Gói Tháng", code: "MONTHLY_STANDARD" },
          },
        ]),
      },
      centerSubscription: { count: jest.fn(async () => 4) },
    } as any;

    const service = new AdsService(prisma, clock, telemetry);

    const active = await service.listActive({});
    expect(active.items).toHaveLength(1);
    expect(prisma.adCampaign.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          isActive: true,
          paymentStatus: "PAID",
          startsAt: { lte: now },
          endsAt: { gt: now },
        }),
      }),
    );

    await expect(service.getB2bRevenue(managerActor)).rejects.toThrow(
      ForbiddenException,
    );

    const rev = await service.getB2bRevenue(superAdmin);
    expect(rev.summary).toEqual({
      subscriptionRevenueVnd: 500_000,
      adCampaignRevenueVnd: 2_000_000,
      totalB2bRevenueVnd: 2_500_000,
      paidInvoicesCount: 1,
      paidCampaignsCount: 1,
      activeSubscriptionsCount: 4,
    });
    expect(rev.monthlyBreakdown[0]).toEqual({
      month: "2030-01",
      subscriptionRevenueVnd: 500_000,
      adCampaignRevenueVnd: 2_000_000,
      totalRevenueVnd: 2_500_000,
    });
  });

  test("ReviewsService restricts reviews to owner CHECKED_IN/COMPLETED bookings and supports manager reply", async () => {
    const createMock = jest.fn(async ({ data }: any) => ({ id: reviewId, ...data }));
    const prisma = {
      booking: {
        findUnique: jest
          .fn()
          // Not checked in yet
          .mockResolvedValueOnce({
            id: bookingId,
            ownerUserId: "user-1",
            ownerUserName: "Khách Chơi",
            status: "CONFIRMED",
            reservation: { centerId },
            review: null,
          })
          // Duplicate review
          .mockResolvedValueOnce({
            id: bookingId,
            ownerUserId: "user-1",
            ownerUserName: "Khách Chơi",
            status: "CHECKED_IN",
            reservation: { centerId },
            review: { id: reviewId },
          })
          // Valid checked-in booking
          .mockResolvedValueOnce({
            id: bookingId,
            ownerUserId: "user-1",
            ownerUserName: "Khách Chơi",
            status: "COMPLETED",
            reservation: { centerId },
            review: null,
          }),
      },
      centerReview: {
        create: createMock,
        findUnique: jest.fn(async () => ({
          id: reviewId,
          center: { id: centerId, managerId: "mgr-1", managerAuthVersion: 0 },
        })),
        update: jest.fn(async ({ data }: any) => ({ id: reviewId, ...data })),
      },
    } as any;

    const service = new ReviewsService(prisma, clock, telemetry);

    await expect(
      service.createReview(userActor, bookingId, { rating: 5, comment: "Tốt" }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.createReview(userActor, bookingId, { rating: 5, comment: "Tốt" }),
    ).rejects.toThrow(ConflictException);

    const created = await service.createReview(userActor, bookingId, {
      rating: 5,
      comment: "Sân thảm đẹp",
    });
    expect(created.rating).toBe(5);

    const replied = await service.replyReview(managerActor, reviewId, {
      managerReply: "Cảm ơn bạn đã ủng hộ!",
    });
    expect(replied.managerReply).toBe("Cảm ơn bạn đã ủng hộ!");
  });

  test("DisputesService submits dispute and SUSPEND_CENTER hides center with outbox event", async () => {
    const outbox = new OutboxService(telemetry);
    const outboxCreate = jest.fn(async () => ({}));
    const centerUpdate = jest.fn(async () => ({ id: centerId, isActive: false }));

    const tx = {
      dispute: {
        findUnique: jest.fn(async () => ({
          id: disputeId,
          centerId,
          bookingId,
          center: { id: centerId, name: "Sân Vi Phạm", managerId: "mgr-1", isActive: true },
        })),
        update: jest.fn(async ({ data }: any) => ({ id: disputeId, ...data })),
      },
      center: { update: centerUpdate },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      booking: {
        findUnique: jest.fn(async () => ({
          id: bookingId,
          ownerUserId: "user-1",
          reservation: { centerId },
        })),
      },
      dispute: {
        create: jest.fn(async ({ data }: any) => ({ id: disputeId, ...data })),
      },
      $transaction: async (fn: (t: any) => any) => fn(tx),
    } as any;

    const service = new DisputesService(prisma, outbox, clock, telemetry);

    const submitted = await service.submit(userActor, {
      category: "QR_NOT_APPROVED",
      bookingId,
      description: "Đã chuyển khoản 200k nhưng chủ sân không duyệt và từ chối mở sân",
    });
    expect(submitted.centerId).toBe(centerId);

    await expect(
      service.resolve(managerActor, disputeId, {
        status: "RESOLVED",
        actionTaken: "SUSPEND_CENTER",
        resolutionNote: "Không có quyền",
      }),
    ).rejects.toThrow(ForbiddenException);

    const resolved = await service.resolve(superAdmin, disputeId, {
      status: "RESOLVED",
      actionTaken: "SUSPEND_CENTER",
      resolutionNote: "Xác nhận chủ sân cố tình từ chối giao sân sau khi nhận tiền",
    });
    expect(resolved.actionTaken).toBe("SUSPEND_CENTER");
    expect(centerUpdate).toHaveBeenCalledWith({
      where: { id: centerId },
      data: { isActive: false },
    });
    expect(outboxCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "booking.center-assigned.v1",
          payload: expect.objectContaining({ centerId, isActive: false }),
        }),
      }),
    );
  });
});
