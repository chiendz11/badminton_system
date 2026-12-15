import {
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { encryptCenterSecret } from "../../src/common/domain/center-payment";
import {
  DEFAULT_PAYOS_GRACE_BUFFER_SECONDS,
  payosLinkExpiredAtUnix,
} from "../../src/common/domain/payment";
import { BookingsQueryService } from "../../src/modules/bookings/bookings-query.service";
import { PaymentsService } from "../../src/modules/payments/payments.service";

const centerId = "11111111-1111-4111-8111-111111111111";
const courtId = "22222222-2222-4222-8222-222222222222";
const bookingId = "33333333-3333-4333-8333-333333333333";
const reservationId = "44444444-4444-4444-8444-444444444444";
const attemptId = "55555555-5555-4555-8555-555555555555";

const now = new Date("2030-01-09T10:00:00Z");
const clock = { now: () => now } as any;
const telemetry = {
  event: jest.fn(),
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
  metrics: {
    conflicts: { inc: jest.fn() },
    transactions: { startTimer: () => jest.fn() },
  },
} as any;

const userActor = {
  userId: "user-1",
  name: "Khách",
  role: "user" as const,
  authVersion: 0,
  loyaltyPoints: 0,
};
const staffActor = {
  userId: "staff-1",
  name: "Nhân viên",
  role: "staff" as const,
  centerId,
  authVersion: 0,
  loyaltyPoints: 0,
};
const managerActor = {
  userId: "mgr-1",
  name: "Quản lý",
  role: "center_manager" as const,
  authVersion: 0,
  loyaltyPoints: 0,
};

describe("Flow 4: PayOS Grace Buffer, Per-Center PayOS, Reconciliations & Manual Payment Info", () => {
  test("payosLinkExpiredAtUnix stops PayOS link 2 minutes before DB expiresAt and clamps to >= +60s", () => {
    const start = new Date("2030-01-09T10:00:00Z");
    const dbExpiresAt = new Date("2030-01-09T10:15:00Z");
    expect(DEFAULT_PAYOS_GRACE_BUFFER_SECONDS).toBe(120);
    expect(payosLinkExpiredAtUnix(dbExpiresAt, start)).toBe(
      Math.floor(new Date("2030-01-09T10:13:00Z").getTime() / 1000),
    );

    const shortExpiry = new Date("2030-01-09T10:02:00Z");
    expect(payosLinkExpiredAtUnix(shortExpiry, start)).toBe(
      Math.floor(new Date("2030-01-09T10:01:00Z").getTime() / 1000),
    );
  });

  test("checkout uses decrypted CenterPaymentConfig when center is PAYOS_AUTO even without global env PayOS", async () => {
    const apiKeyEnc = encryptCenterSecret("center-api-key-secret");
    const checksumEnc = encryptCenterSecret("center-checksum-secret");
    const createdAttempt = {
      id: attemptId,
      bookingId,
      userId: "user-1",
      amount: 120000,
      status: "PENDING",
      providerOrderCode: 100001n,
      checkoutUrl: null,
      expiresAt: new Date("2030-01-09T10:15:00Z"),
      idempotencyKey: "pay-key-1",
      fingerprint: "fp",
    };

    const tx = {
      paymentAttempt: {
        findUnique: jest.fn(async () => null),
        findFirst: jest.fn(async () => null),
        updateMany: jest.fn(async () => ({ count: 0 })),
        create: jest.fn(async () => createdAttempt),
      },
      booking: {
        findUnique: jest.fn(async () => ({
          id: bookingId,
          reservationId,
          ownerUserId: "user-1",
          status: "CONFIRMED",
          paymentStatus: "UNPAID",
          reservation: {
            id: reservationId,
            centerId,
            date: "2030-01-10",
            totalPrice: 120000,
            selections: [{ courtId, courtName: "Sân 1", slots: [1080], price: 120000 }],
            center: {
              id: centerId,
              paymentConfig: {
                mode: "PAYOS_AUTO",
                payosClientId: "center-client-id",
                payosApiKeyEnc: apiKeyEnc,
                payosChecksumKeyEnc: checksumEnc,
              },
            },
          },
        })),
      },
      $queryRaw: jest.fn(async () => [{ next: 100001n }]),
    };

    const prisma = {
      paymentAttempt: {
        update: jest.fn(async ({ data }: any) => ({
          ...createdAttempt,
          ...data,
        })),
      },
    } as any;

    const provider = {
      name: "payos",
      isConfigured: () => false,
      createPaymentLink: jest.fn(),
      createPaymentLinkForConfig: jest.fn(async () => ({
        checkoutUrl: "https://pay.payos.vn/center-link",
        paymentLinkId: "plink-center-1",
      })),
      verifyWebhook: jest.fn(),
      verifyWebhookForConfig: jest.fn(),
    } as any;

    const service = new PaymentsService(
      prisma,
      {
        lock: jest.fn(async () => undefined),
        run: jest.fn(async (_op: string, work: (t: any) => Promise<any>) => work(tx)),
      } as any,
      clock,
      telemetry,
      { recordPaymentSucceeded: jest.fn(), recordPaymentReconciliation: jest.fn() } as any,
      provider,
    );

    const view = await service.checkout(userActor, bookingId, "pay-key-1");
    expect(view.checkoutUrl).toBe("https://pay.payos.vn/center-link");
    expect(provider.createPaymentLinkForConfig).toHaveBeenCalledWith(
      expect.objectContaining({ orderCode: 100001, amount: 120000 }),
      expect.objectContaining({
        clientId: "center-client-id",
        apiKey: "center-api-key-secret",
        checksumKey: "center-checksum-secret",
      }),
    );

    // Without center PAYOS_AUTO and without global env config -> 503 before creating attempt
    tx.booking.findUnique.mockResolvedValueOnce({
      id: bookingId,
      reservationId,
      ownerUserId: "user-1",
      status: "CONFIRMED",
      paymentStatus: "UNPAID",
      reservation: {
        id: reservationId,
        centerId,
        date: "2030-01-10",
        totalPrice: 120000,
        selections: [{ courtId, courtName: "Sân 1", slots: [1080], price: 120000 }],
        center: { id: centerId, paymentConfig: null as any },
      },
    });
    await expect(
      service.checkout(userActor, bookingId, "pay-key-2"),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  test("listReconciliations enforces manager/super_admin RBAC and scopes items", async () => {
    const prisma = {
      center: {
        findUnique: jest.fn(async () => ({
          id: centerId,
          managerId: "mgr-1",
          managerAuthVersion: 0,
        })),
      },
      paymentAttempt: {
        findMany: jest.fn(async () => [
          {
            id: attemptId,
            bookingId,
            amount: 100000,
            status: "REQUIRES_RECONCILIATION",
            expiresAt: now,
            settledAt: now,
            booking: {
              ownerUserName: "Anh Hùng",
              reservation: {
                centerId,
                date: "2030-01-10",
                selections: [],
                center: { name: "Cụm Sân Cầu Giấy" },
              },
            },
          },
        ]),
      },
    } as any;

    const service = new PaymentsService(
      prisma,
      {} as any,
      clock,
      telemetry,
      {} as any,
      { isConfigured: () => true, name: "payos" } as any,
    );

    await expect(service.listReconciliations(userActor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    await expect(service.listReconciliations(staffActor)).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    const res = await service.listReconciliations(managerActor, centerId);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      paymentAttemptId: attemptId,
      bookingId,
      centerName: "Cụm Sân Cầu Giấy",
      customerName: "Anh Hùng",
    });
  });

  test("BookingsQueryService.manualPaymentInfo returns VietQR details without secrets", async () => {
    const prisma = {
      booking: {
        findUnique: jest.fn(async () => ({
          id: bookingId,
          ownerUserId: "user-1",
          status: "CONFIRMED",
          paymentStatus: "UNPAID",
          createdAt: now,
          billImageFileId: null,
          reservation: {
            centerId,
            date: "2030-01-10",
            totalPrice: 120000,
            expiresAt: new Date("2030-01-09T10:15:00Z"),
            selections: [{ courtId, courtName: "Sân 1", slots: [1080], price: 120000 }],
            center: {
              id: centerId,
              name: "Cụm Sân Cầu Giấy",
              managerId: "mgr-1",
              managerAuthVersion: 0,
              paymentConfig: {
                mode: "VIETQR_MANUAL",
                bankBin: "970415",
                bankAccountNo: "123456789",
                bankAccountName: "NGUYEN VAN A",
                payosApiKeyEnc: "secret-should-not-appear",
              },
            },
          },
        })),
      },
    } as any;

    const query = new BookingsQueryService(prisma, {} as any, clock);
    const info = await query.manualPaymentInfo(userActor, bookingId);
    expect(info).toMatchObject({
      bookingId,
      centerId,
      amount: 120000,
      configured: true,
      bankBin: "970415",
      bankAccountNo: "123456789",
      transferContent: `DATSAN ${bookingId.slice(0, 8).toUpperCase()}`,
    });
    expect(info.vietQrUrl).toContain("https://img.vietqr.io/image/970415-123456789");
    expect(JSON.stringify(info)).not.toContain("secret-should-not-appear");

    prisma.booking.findUnique.mockResolvedValueOnce(null);
    await expect(
      query.manualPaymentInfo(userActor, bookingId),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
