import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { encryptCenterSecret } from "../../src/common/domain/center-payment";
import {
  canPublishCenter,
  computeRenewalWindow,
  dueSubscriptionReminderDays,
} from "../../src/common/domain/subscription";
import { OutboxService } from "../../src/infrastructure/outbox/outbox.service";
import { CentersService } from "../../src/modules/centers/centers.service";
import { PartnersService } from "../../src/modules/partners/partners.service";
import { SubscriptionLifecycleWorker } from "../../src/modules/subscriptions/subscription-lifecycle.worker";
import { SubscriptionsService } from "../../src/modules/subscriptions/subscriptions.service";

const centerId = "11111111-1111-4111-8111-111111111111";
const appId = "22222222-2222-4222-8222-222222222222";
const planId = "33333333-3333-4333-8333-333333333333";
const subId = "44444444-4444-4444-8444-444444444444";
const invoiceId = "55555555-5555-4555-8555-555555555555";

const now = new Date("2030-01-10T10:00:00Z");
const clock = { now: () => now } as any;
const telemetry = {
  context: { getStore: () => ({ requestId: "req-test-1" }) },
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
  name: "Chủ Sân 1",
  role: "center_manager" as const,
  authVersion: 0,
  loyaltyPoints: 0,
};

describe("Wave 2A: Partner Onboarding & SaaS B2B Subscription", () => {
  test("domain helpers compute renewal window preserving remaining days and reminder windows", () => {
    const existingEnd = new Date("2030-01-20T10:00:00Z");
    const renewed = computeRenewalWindow({ endsAt: existingEnd }, now, 30, 3);
    expect(renewed.endsAt.toISOString()).toBe("2030-02-19T10:00:00.000Z");
    expect(renewed.graceEndsAt.toISOString()).toBe("2030-02-22T10:00:00.000Z");

    const expiredEnd = new Date("2030-01-05T10:00:00Z");
    const renewedAfterExpiry = computeRenewalWindow(
      { endsAt: expiredEnd },
      now,
      30,
      3,
    );
    expect(renewedAfterExpiry.endsAt.toISOString()).toBe(
      "2030-02-09T10:00:00.000Z",
    );

    expect(dueSubscriptionReminderDays(new Date("2030-01-17T08:00:00Z"), now)).toBe(7);
    expect(dueSubscriptionReminderDays(new Date("2030-01-13T08:00:00Z"), now)).toBe(3);
    expect(dueSubscriptionReminderDays(new Date("2030-01-11T08:00:00Z"), now)).toBe(1);
    expect(dueSubscriptionReminderDays(new Date("2030-01-25T08:00:00Z"), now)).toBeNull();
  });

  test("canPublishCenter requires valid paymentConfig and active/trial subscription", () => {
    const missingPay = canPublishCenter({
      paymentConfig: null,
      subscription: { status: "TRIAL", graceEndsAt: new Date("2030-01-20T00:00:00Z") },
      now,
    });
    expect(missingPay.ok).toBe(false);
    expect(missingPay.reasons[0]).toContain("ngân hàng / VietQR");

    const suspended = canPublishCenter({
      paymentConfig: {
        mode: "VIETQR_MANUAL",
        bankBin: "970415",
        bankAccountNo: "123456",
        bankAccountName: "CHU SAN",
      },
      subscription: { status: "SUSPENDED", graceEndsAt: new Date("2030-01-01T00:00:00Z") },
      now,
    });
    expect(suspended.ok).toBe(false);

    const ready = canPublishCenter({
      paymentConfig: {
        mode: "PAYOS_AUTO",
        bankBin: "970415",
        bankAccountNo: "123456",
        bankAccountName: "CHU SAN",
        payosClientId: "cid",
        payosApiKeyEnc: encryptCenterSecret("api"),
        payosChecksumKeyEnc: encryptCenterSecret("chk"),
      },
      subscription: { status: "ACTIVE", graceEndsAt: new Date("2030-02-01T00:00:00Z") },
      now,
    });
    expect(ready.ok).toBe(true);
    expect(ready.reasons).toEqual([]);
  });

  test("CentersService.publishCenter activates draft center only when readiness checks pass", async () => {
    const outbox = new OutboxService(telemetry);
    const recordCenterAssignedSpy = jest.spyOn(outbox, "recordCenterAssigned");

    const txFail = {
      center: {
        findUnique: jest.fn(async () => ({
          id: centerId,
          managerId: "mgr-1",
          managerAuthVersion: 0,
          name: "CLB Nháp",
          isActive: false,
          paymentConfig: null,
          subscription: { status: "TRIAL", graceEndsAt: new Date("2030-01-24T00:00:00Z") },
        })),
      },
    };
    const transactionsFail = {
      lock: jest.fn(async () => {}),
      run: async (_name: string, fn: (tx: any) => any) => fn(txFail),
    } as any;

    const centersFail = new CentersService(
      {} as any,
      transactionsFail,
      clock,
      telemetry,
      outbox,
      {} as any,
    );
    await expect(
      centersFail.publishCenter(managerActor, centerId),
    ).rejects.toThrow(BadRequestException);

    const txOk = {
      center: {
        findUnique: jest.fn(async () => ({
          id: centerId,
          managerId: "mgr-1",
          managerAuthVersion: 0,
          name: "CLB Sẵn Sàng",
          isActive: false,
          paymentConfig: {
            mode: "VIETQR_MANUAL",
            bankBin: "970415",
            bankAccountNo: "987654",
            bankAccountName: "CHU SAN",
          },
          subscription: { status: "TRIAL", graceEndsAt: new Date("2030-01-24T00:00:00Z") },
        })),
        update: jest.fn(async () => ({
          id: centerId,
          name: "CLB Sẵn Sàng",
          managerId: "mgr-1",
          isActive: true,
        })),
      },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
      outboxEvent: { create: jest.fn(async () => ({})) },
    };
    const transactionsOk = {
      lock: jest.fn(async () => {}),
      run: async (_name: string, fn: (tx: any) => any) => fn(txOk),
    } as any;
    const centersOk = new CentersService(
      {} as any,
      transactionsOk,
      clock,
      telemetry,
      outbox,
      {} as any,
    );
    const published = await centersOk.publishCenter(managerActor, centerId);
    expect(published.published).toBe(true);
    expect(published.isActive).toBe(true);
    expect(recordCenterAssignedSpy).toHaveBeenCalled();
  });

  test("PartnersService approves NEW_PARTNER into draft Center + TRIAL subscription + temp credentials", async () => {
    const application = {
      id: appId,
      type: "NEW_PARTNER",
      status: "PENDING_REVIEW",
      applicantUserId: null,
      applicantName: "Nguyễn Chủ Sân",
      applicantEmail: "owner@sancaugiay.vn",
      applicantPhone: "0912345678",
      centerName: "Sân Cầu Giấy Mới",
      address: "100 Trần Thái Tông, Cầu Giấy",
      totalCourts: 4,
      documentFileIds: [],
      requestedPlanCode: "TRIAL_14",
      notes: "",
    };

    const plan = {
      id: planId,
      code: "TRIAL_14",
      name: "Dùng thử 14 ngày",
      billingCycle: "TRIAL",
      priceVnd: 0,
      durationDays: 14,
      isActive: true,
    };

    const identityClient = {
      provisionPartnerManager: jest.fn(async () => ({
        user: {
          userId: "mgr-new-1",
          email: "owner@sancaugiay.vn",
          name: "Nguyễn Chủ Sân",
          phone: "0912345678",
          role: "center_manager",
          authVersion: 0,
          mustChangePassword: true,
        },
        temporaryPassword: "TempPassword@1",
        created: true,
      })),
      assignCenterManager: jest.fn(),
      account: jest.fn(),
    } as any;

    const tx = {
      partnerApplication: {
        findUnique: jest.fn(async () => application),
        update: jest.fn(async ({ data }: any) => ({ ...application, ...data })),
      },
      center: {
        create: jest.fn(async ({ data }: any) => ({
          id: data.id,
          name: data.name,
          isActive: data.isActive,
          managerId: data.managerId,
        })),
      },
      centerSubscription: {
        create: jest.fn(async ({ data }: any) => ({
          id: subId,
          ...data,
          plan,
        })),
      },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
      outboxEvent: { create: jest.fn(async () => ({})) },
    };

    const prisma = {
      partnerApplication: { findUnique: jest.fn(async () => application) },
      subscriptionPlan: { findFirst: jest.fn(async () => plan) },
      $transaction: async (fn: (t: any) => any) => fn(tx),
    } as any;

    const service = new PartnersService(
      prisma,
      identityClient,
      new OutboxService(telemetry),
      clock,
      telemetry,
    );

    await expect(
      service.approve(managerActor, appId, {}, "Bearer mgr-token"),
    ).rejects.toThrow(ForbiddenException);

    const res = await service.approve(
      superAdmin,
      appId,
      { initialStatus: "TRIAL", trialDays: 14 },
      "Bearer admin-token",
    );
    expect(identityClient.provisionPartnerManager).toHaveBeenCalledTimes(1);
    expect(res.center.isActive).toBe(false);
    expect(res.subscription.status).toBe("TRIAL");
    expect(res.credentials?.temporaryPassword).toBe("TempPassword@1");
    expect(res.credentials?.mustChangePassword).toBe(true);
    expect(res.application.status).toBe("APPROVED");
  });

  test("SubscriptionsService checkout uses platform PayOS and webhook reactivates auto-hidden center", async () => {
    const monthlyPlan = {
      id: planId,
      code: "MONTHLY_STANDARD",
      name: "Gói Tháng",
      billingCycle: "MONTHLY",
      priceVnd: 500_000,
      durationDays: 30,
      isActive: true,
    };

    const createdInvoice = {
      id: invoiceId,
      subscriptionId: subId,
      centerId,
      planId,
      userId: "mgr-1",
      amount: 500_000,
      currency: "VND",
      status: "PENDING",
      providerOrderCode: 1790000001n,
      checkoutUrl: null,
      providerPaymentLinkId: null,
      expiresAt: new Date("2030-01-10T10:15:00Z"),
      idempotencyKey: "sub-idem-1",
      fingerprint: "fp",
      paidAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const provider = {
      name: "payos",
      isConfigured: () => true,
      createPaymentLink: jest.fn(async () => ({
        checkoutUrl: "https://pay.payos.vn/web/saas-1",
        paymentLinkId: "plink-saas-1",
      })),
      verifyWebhook: jest.fn(async () => ({
        orderCode: 1790000001,
        amount: 500_000,
        code: "00",
        reference: "FT-SAAS-1",
      })),
    } as any;

    const txCheckout = {
      $queryRaw: jest.fn(async () => [{ next: 1790000001n }]),
      center: {
        findUnique: jest.fn(async () => ({
          id: centerId,
          managerId: "mgr-1",
          managerAuthVersion: 0,
          subscription: {
            id: subId,
            centerId,
            status: "SUSPENDED",
            endsAt: new Date("2030-01-01T10:00:00Z"),
            autoHiddenAt: new Date("2030-01-04T10:00:00Z"),
          },
        })),
      },
      subscriptionInvoice: {
        findUnique: jest.fn(async () => null),
        updateMany: jest.fn(async () => ({ count: 0 })),
        findFirst: jest.fn(async () => null),
        create: jest.fn(async () => createdInvoice),
      },
    };

    const txWebhook = {
      subscriptionInvoice: {
        findUnique: jest.fn(async () => ({
          ...createdInvoice,
          subscription: {
            id: subId,
            centerId,
            status: "SUSPENDED",
            endsAt: new Date("2030-01-01T10:00:00Z"),
            autoHiddenAt: new Date("2030-01-04T10:00:00Z"),
          },
          plan: monthlyPlan,
          center: { id: centerId, name: "Cụm Sân 1", managerId: "mgr-1" },
        })),
        update: jest.fn(async ({ data }: any) => ({ ...createdInvoice, ...data })),
      },
      centerSubscription: {
        update: jest.fn(async ({ data }: any) => ({ id: subId, ...data })),
      },
      center: {
        update: jest.fn(async () => ({ id: centerId, isActive: true })),
      },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
      outboxEvent: { create: jest.fn(async () => ({})) },
    };

    let currentPhase: "checkout" | "webhook" = "checkout";
    const transactions = {
      lock: jest.fn(async () => {}),
      run: async (_name: string, fn: (tx: any) => any) =>
        fn(currentPhase === "checkout" ? txCheckout : txWebhook),
    } as any;

    const prisma = {
      subscriptionPlan: { findFirst: jest.fn(async () => monthlyPlan) },
      $queryRaw: jest.fn(async () => [{ next: 1790000001n }]),
      subscriptionInvoice: {
        update: jest.fn(async ({ data }: any) => ({
          ...createdInvoice,
          ...data,
        })),
        findUnique: jest.fn(async () => createdInvoice),
      },
    } as any;

    const service = new SubscriptionsService(
      prisma,
      transactions,
      new OutboxService(telemetry),
      clock,
      telemetry,
      provider,
    );

    const checkout = await service.checkout(
      managerActor,
      centerId,
      { planCode: "MONTHLY_STANDARD" },
      "sub-idem-1",
    );
    expect(checkout.checkoutUrl).toBe("https://pay.payos.vn/web/saas-1");
    expect(provider.createPaymentLink).toHaveBeenCalledWith(
      expect.objectContaining({
        orderCode: 1790000001,
        amount: 500_000,
      }),
    );

    currentPhase = "webhook";
    const settled = await service.handlePayosWebhook({ raw: true });
    expect(settled.status).toBe("PAID");
    expect((settled as { reactivated?: boolean }).reactivated).toBe(true);
    expect(txWebhook.center.update).toHaveBeenCalledWith({
      where: { id: centerId },
      data: { isActive: true },
    });
  });

  test("SubscriptionLifecycleWorker auto-hides expired centers past grace period and emits contract.expiry-reminder.v1", async () => {
    const outbox = new OutboxService(telemetry);
    const outboxCreate = jest.fn(async () => ({}));

    const tx = {
      centerSubscription: {
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      center: { update: jest.fn(async () => ({})) },
      subscriptionReminder: {
        createMany: jest.fn(async () => ({ count: 1 })),
      },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
      outboxEvent: { create: outboxCreate },
    };

    const prisma = {
      subscriptionInvoice: {
        updateMany: jest.fn(async () => ({ count: 2 })),
      },
      centerSubscription: {
        updateMany: jest.fn(async () => ({ count: 1 })),
        findMany: jest
          .fn()
          .mockResolvedValueOnce([
            {
              id: subId,
              centerId,
              endsAt: new Date("2030-01-05T10:00:00Z"),
              graceEndsAt: new Date("2030-01-08T10:00:00Z"),
              center: {
                id: centerId,
                name: "Sân Quá Hạn",
                managerId: "mgr-1",
                isActive: true,
              },
            },
          ])
          .mockResolvedValueOnce([
            {
              id: "66666666-6666-4666-8666-666666666666",
              centerId: "77777777-7777-4777-8777-777777777777",
              endsAt: new Date("2030-01-13T08:00:00Z"),
              center: {
                id: "77777777-7777-4777-8777-777777777777",
                managerId: "mgr-2",
              },
            },
          ]),
      },
      $transaction: async (fn: (t: any) => any) => fn(tx),
    } as any;

    const worker = new SubscriptionLifecycleWorker(
      prisma,
      outbox,
      clock,
      telemetry,
    );
    const result = await worker.runCycle();
    expect(result).toEqual({
      expiredInvoices: 2,
      markedPastDue: 1,
      suspendedCenters: 1,
      remindersEnqueued: 1,
    });
    expect(tx.center.update).toHaveBeenCalledWith({
      where: { id: centerId },
      data: { isActive: false },
    });
    expect(outboxCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "contract.expiry-reminder.v1",
          payload: expect.objectContaining({
            daysRemaining: 3,
            managerId: "mgr-2",
            endDate: "2030-01-13",
          }),
        }),
      }),
    );
  });
});
