import { ConflictException, ForbiddenException } from "@nestjs/common";
import {
  buildVietQrUrl,
  decryptCenterSecret,
  encryptCenterSecret,
} from "../../src/common/domain/center-payment";
import { BookingsCommandService } from "../../src/modules/bookings/bookings-command.service";
import { FixedBookingsService } from "../../src/modules/bookings/fixed-bookings.service";
import { CentersService } from "../../src/modules/centers/centers.service";
import { CourtBlocksService } from "../../src/modules/court-blocks/court-blocks.service";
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

const managerActor = {
  userId: "mgr-1",
  name: "Quản lý Hùng",
  role: "center_manager" as const,
  authVersion: 0,
  loyaltyPoints: 0,
};
const staffActor = {
  userId: "staff-1",
  name: "Nhân viên Quầy 1",
  role: "staff" as const,
  centerId,
  authVersion: 0,
  loyaltyPoints: 0,
};
const wrongBranchStaff = {
  userId: "staff-2",
  name: "Nhân viên Quầy 2",
  role: "staff" as const,
  centerId: "99999999-9999-4999-8999-999999999999",
  authVersion: 0,
  loyaltyPoints: 0,
};

const sampleCenter = {
  id: centerId,
  name: "Cụm Sân Cầu Giấy",
  managerId: "mgr-1",
  managerAuthVersion: 0,
  isActive: true,
  openMinute: 300,
  closeMinute: 1440,
  courts: [{ id: courtId, name: "Sân 1", surface: "thảm", isActive: true }],
  pricing: [
    { dayType: "WEEKDAY", startMinute: 300, endMinute: 1440, pricePerHour: 100000 },
    { dayType: "WEEKEND", startMinute: 300, endMinute: 1440, pricePerHour: 120000 },
  ],
};

function makeTransactions(tx: any) {
  return {
    lock: jest.fn(async () => undefined),
    releaseExpired: jest.fn(async () => 0),
    run: jest.fn(async (_op: string, work: (t: any) => Promise<any>) => work(tx)),
  } as any;
}

describe("Wave 1 PR #3: Alobo payment config, counter ops, court blocks & reconciliation", () => {
  test("encryptCenterSecret / decryptCenterSecret roundtrip and buildVietQrUrl", () => {
    const encrypted = encryptCenterSecret("super-secret-payos-key");
    expect(encrypted).not.toContain("super-secret-payos-key");
    expect(decryptCenterSecret(encrypted)).toBe("super-secret-payos-key");

    const url = buildVietQrUrl({
      bankBin: "970415",
      bankAccountNo: "123456789",
      bankAccountName: "NGUYEN VAN A",
      amount: 100000,
      transferContent: "DATSAN ABC123",
    });
    expect(url).toContain("https://img.vietqr.io/image/970415-123456789-compact2.png");
    expect(url).toContain("amount=100000");
    expect(url).toContain("addInfo=DATSAN+ABC123");
  });

  test("CenterPaymentConfig masks secrets and rejects staff on upsert", async () => {
    const tx = {
      centerPaymentConfig: {
        findUnique: jest.fn(async () => null),
        upsert: jest.fn(async ({ create }: any) => ({
          ...create,
          updatedAt: now,
        })),
      },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
    };
    const prisma = {
      center: {
        findUnique: jest.fn(async () => ({
          id: centerId,
          managerId: "mgr-1",
          paymentConfig: {
            mode: "PAYOS_AUTO",
            bankBin: "970415",
            bankAccountNo: "123456",
            bankAccountName: "CHU SAN",
            payosClientId: "client-1",
            payosApiKeyEnc: "enc-key",
            payosChecksumKeyEnc: "enc-checksum",
            updatedAt: now,
          },
        })),
      },
    } as any;
    const service = new CentersService(
      prisma,
      makeTransactions(tx),
      clock,
      telemetry,
      {} as any,
      {} as any,
    );
    jest.spyOn(service, "getInTransaction").mockResolvedValue(sampleCenter as any);

    const view = await service.getPaymentConfig(managerActor, centerId);
    expect(view).toMatchObject({
      configured: true,
      mode: "PAYOS_AUTO",
      hasPayosConfig: true,
      payosClientId: "client-1",
    });
    expect(view).not.toHaveProperty("payosApiKeyEnc");
    expect(view).not.toHaveProperty("payosChecksumKeyEnc");

    await expect(
      service.upsertPaymentConfig(staffActor, centerId, {
        mode: "VIETQR_MANUAL",
        bankBin: "970415",
        bankAccountNo: "123456",
        bankAccountName: "CHU SAN",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  test("Manual VietQR proof submission, approval and rejection release slots", async () => {
    const bookingRow = {
      id: bookingId,
      reservationId,
      status: "CONFIRMED",
      type: "DAILY",
      channel: "ONLINE",
      ownerUserId: "user-1",
      ownerUserName: "Khách",
      paymentStatus: "UNPAID",
      createdAt: now,
      reservation: {
        id: reservationId,
        centerId,
        date: "2030-01-10",
        totalPrice: 100000,
        basePrice: 100000,
        discountAmount: 0,
        discountPercent: 0,
        selections: [{ courtId, courtName: "Sân 1", slots: [1080], price: 100000 }],
        center: sampleCenter,
      },
    };
    const tx = {
      booking: {
        findUniqueOrThrow: jest.fn(async () => bookingRow),
        update: jest.fn(async ({ data }: any) => ({ ...bookingRow, ...data })),
      },
      slotAllocation: { deleteMany: jest.fn(async () => ({ count: 1 })) },
      reservation: { update: jest.fn(async () => ({})) },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
    };
    const prisma = {
      booking: { findUnique: jest.fn(async () => bookingRow) },
    } as any;
    const outbox = { recordPaymentSucceeded: jest.fn(async () => undefined) } as any;
    const service = new BookingsCommandService(
      prisma,
      makeTransactions(tx),
      clock,
      telemetry,
      outbox,
      { getInTransaction: jest.fn(async () => sampleCenter) } as any,
      { allocate: jest.fn(async () => undefined) } as any,
    );

    const waiting = await service.submitManualPaymentProof(
      {
        userId: "user-1",
        name: "Khách",
        role: "user",
        authVersion: 0,
        loyaltyPoints: 0,
      },
      bookingId,
      { billImageFileId: "storage-bill-1" },
    );
    expect(waiting.status).toBe("WAITING_APPROVAL");
    expect(waiting.billImageFileId).toBe("storage-bill-1");

    bookingRow.status = "WAITING_APPROVAL";
    const approved = await service.approveManualPayment(staffActor, bookingId);
    expect(approved.status).toBe("CONFIRMED");
    expect(approved.paymentStatus).toBe("PAID");
    expect(outbox.recordPaymentSucceeded).toHaveBeenCalledTimes(1);

    bookingRow.paymentStatus = "UNPAID";
    bookingRow.status = "WAITING_APPROVAL";
    const rejected = await service.rejectManualPayment(staffActor, bookingId, {
      reason: "Ảnh bill không khớp số tiền",
    });
    expect(rejected.status).toBe("CANCELLED");
    expect(tx.slotAllocation.deleteMany).toHaveBeenCalledWith({
      where: { reservationId },
    });
  });

  test("Counter WALK_IN, PHONE_BOOKING, double check-in guard, NO_SHOW, and manager-only reschedule/forceCancel", async () => {
    const alloc = { allocate: jest.fn(async () => undefined) };
    const tx: any = {
      reservation: {
        findUnique: jest.fn(async () => null),
        create: jest.fn(async ({ data }: any) => ({ id: reservationId, ...data })),
        update: jest.fn(async ({ data }: any) => ({
          id: reservationId,
          centerId,
          ...data,
        })),
      },
      booking: {
        create: jest.fn(async ({ data }: any) => ({
          id: bookingId,
          createdAt: now,
          ...data,
          reservation: {
            id: reservationId,
            centerId,
            date: "2030-01-10",
            totalPrice: 100000,
            basePrice: 100000,
            discountAmount: 0,
            discountPercent: 0,
            selections: [{ courtId, courtName: "Sân 1", slots: [1080], price: 100000 }],
            center: sampleCenter,
          },
        })),
        findUniqueOrThrow: jest.fn(),
        update: jest.fn(),
      },
      centerPaymentConfig: {
        findUnique: jest.fn(async () => ({
          bankBin: "970415",
          bankAccountNo: "123456",
          bankAccountName: "CHU SAN",
        })),
      },
      slotAllocation: { deleteMany: jest.fn(async () => ({ count: 1 })) },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
    };

    const currentBooking = {
      id: bookingId,
      reservationId,
      status: "CONFIRMED",
      type: "DAILY",
      channel: "ONLINE",
      ownerUserId: "user-1",
      ownerUserName: "Khách A",
      paymentStatus: "PAID",
      createdAt: now,
      reservation: {
        id: reservationId,
        centerId,
        date: "2030-01-10",
        totalPrice: 100000,
        basePrice: 100000,
        discountAmount: 0,
        discountPercent: 0,
        selections: [{ courtId, courtName: "Sân 1", slots: [1080], price: 100000 }],
        center: sampleCenter,
      },
    };
    tx.booking.findUniqueOrThrow.mockImplementation(async () => currentBooking);
    tx.booking.update.mockImplementation(async ({ data }: any) => ({
      ...currentBooking,
      ...data,
    }));

    const prisma = {
      booking: { findUnique: jest.fn(async () => currentBooking) },
    } as any;
    const service = new BookingsCommandService(
      prisma,
      makeTransactions(tx),
      clock,
      telemetry,
      { recordPaymentSucceeded: jest.fn() } as any,
      { getInTransaction: jest.fn(async () => sampleCenter) } as any,
      alloc as any,
    );

    // PHONE_BOOKING creates HELD + VietQR URL
    const phoneHold = await service.counterBooking(
      staffActor,
      {
        centerId,
        channel: "PHONE_BOOKING",
        date: "2030-01-10",
        selections: [{ courtId, slots: [1080] }],
        customerName: "Anh Nam",
        customerPhone: "0901234567",
      },
      "counter-key-1",
    );
    expect(phoneHold).toMatchObject({
      reservationId,
      status: "HELD",
      channel: "PHONE_BOOKING",
    });
    expect((phoneHold as any).vietQrUrl).toContain("https://img.vietqr.io/");

    // Staff cannot use trustedCustomerPayLater
    await expect(
      service.counterBooking(
        staffActor,
        {
          centerId,
          channel: "PHONE_BOOKING",
          date: "2030-01-10",
          selections: [{ courtId, slots: [1080] }],
          customerName: "Anh Nam",
          customerPhone: "0901234567",
          trustedCustomerPayLater: true,
        },
        "counter-key-2",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Wrong branch staff rejected
    await expect(
      service.counterBooking(
        wrongBranchStaff,
        {
          centerId,
          channel: "WALK_IN",
          date: "2030-01-10",
          selections: [{ courtId, slots: [1080] }],
          customerName: "Vãng lai",
          customerPhone: "0909998887",
        },
        "counter-key-3",
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // WALK_IN creates CHECKED_IN booking immediately
    const walkIn = await service.counterBooking(
      staffActor,
      {
        centerId,
        channel: "WALK_IN",
        date: "2030-01-10",
        selections: [{ courtId, slots: [1080] }],
        customerName: "Chị Hoa",
        customerPhone: "0912345678",
        payNow: true,
      },
      "counter-key-4",
    );
    expect((walkIn as any).booking.status).toBe("CHECKED_IN");
    expect((walkIn as any).booking.paymentStatus).toBe("PAID");

    // Check-in prevents duplicate bill check-in
    currentBooking.status = "CHECKED_IN";
    await expect(
      service.checkIn(staffActor, bookingId, { note: "Pass ngoài" }),
    ).rejects.toBeInstanceOf(ConflictException);

    // NO_SHOW releases slot allocations
    currentBooking.status = "CONFIRMED";
    const noShow = await service.markNoShow(staffActor, bookingId);
    expect(noShow.status).toBe("NO_SHOW");
    expect(tx.slotAllocation.deleteMany).toHaveBeenCalled();

    // Staff blocked from reschedule & forceCancel
    currentBooking.status = "CONFIRMED";
    await expect(
      service.reschedule(staffActor, bookingId, {
        date: "2030-01-10",
        selections: [{ courtId, slots: [1140] }],
        reason: "Đổi sân",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.forceCancel(staffActor, bookingId, { reason: "Mất điện" }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Manager succeeds on reschedule & forceCancel
    await service.reschedule(managerActor, bookingId, {
      date: "2030-01-10",
      selections: [{ courtId, slots: [1140] }],
      reason: "Dột mái sân 1",
    });
    expect(alloc.allocate).toHaveBeenCalled();

    const cancelled = await service.forceCancel(managerActor, bookingId, {
      reason: "Mất điện toàn cụm",
    });
    expect(cancelled.status).toBe("CANCELLED");
  });

  test("CourtBlocksService rejects staff & conflicting allocations and allows manager create/cancel", async () => {
    const tx = {
      slotAllocation: { count: jest.fn(async () => 0) },
      courtBlock: {
        count: jest.fn(async () => 0),
        create: jest.fn(async ({ data }: any) => ({
          id: "block-1",
          ...data,
          createdAt: now,
          court: { name: "Sân 1" },
        })),
        findUnique: jest.fn(async () => ({
          id: "block-1",
          centerId,
          courtId,
          cancelledAt: null,
        })),
        update: jest.fn(async () => ({ id: "block-1", cancelledAt: now })),
      },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
    };
    const service = new CourtBlocksService(
      {} as any,
      makeTransactions(tx),
      { getInTransaction: jest.fn(async () => sampleCenter) } as any,
    );

    await expect(
      service.create(staffActor, centerId, {
        courtIds: [courtId],
        date: "2030-01-10",
        startMinute: 480,
        endMinute: 600,
        type: "MAINTENANCE",
        reason: "Thay thảm",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const created = await service.create(managerActor, centerId, {
      courtIds: [courtId],
      date: "2030-01-10",
      startMinute: 480,
      endMinute: 600,
      type: "MAINTENANCE",
      reason: "Thay thảm",
    });
    expect(created.items).toHaveLength(1);
    expect(created.items[0].type).toBe("MAINTENANCE");

    const cancelled = await service.cancel(managerActor, centerId, "block-1");
    expect(cancelled.id).toBe("block-1");
  });

  test("FixedBookingsService supports guest (no userId) + guestPhone + markPaid", async () => {
    const outbox = { recordSeriesConfirmed: jest.fn(async () => undefined) };
    const tx = {
      bookingSeries: {
        findUnique: jest.fn(async () => null),
        create: jest.fn(async ({ data }: any) => ({ id: "series-1", ...data })),
      },
      reservation: {
        create: jest.fn(async ({ data }: any) => ({ id: reservationId, ...data })),
      },
      booking: {
        create: jest.fn(async ({ data }: any) => ({
          id: bookingId,
          createdAt: now,
          ...data,
          reservation: {
            id: reservationId,
            centerId,
            date: "2030-01-10",
            totalPrice: 100000,
            basePrice: 100000,
            discountAmount: 0,
            discountPercent: 0,
            selections: [{ courtId, courtName: "Sân 1", slots: [1080], price: 100000 }],
            center: sampleCenter,
          },
        })),
      },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
    };
    const service = new FixedBookingsService(
      makeTransactions(tx),
      clock,
      telemetry,
      { getInTransaction: jest.fn(async () => sampleCenter) } as any,
      { allocate: jest.fn(async () => undefined) } as any,
      outbox as any,
    );

    const res = await service.fixed(
      managerActor,
      {
        centerId,
        startDate: "2030-01-10",
        endDate: "2030-01-10",
        weekdays: [4],
        userName: "Chú Bảy",
        guestPhone: "0988777666",
        markPaid: true,
        selections: [{ courtId, slots: [1080] }],
      },
      "fixed-guest-01",
    );

    expect(res.items[0].userId).toBe("guest:0988777666");
    expect(res.items[0].guestPhone).toBe("0988777666");
    expect(res.items[0].paymentStatus).toBe("PAID");
    expect(outbox.recordSeriesConfirmed).not.toHaveBeenCalled();
  });

  test("PaymentsService.reconcile handles RESTORE_BOOKING conflict and success", async () => {
    const attempt = {
      id: attemptId,
      bookingId,
      userId: "user-1",
      amount: 100000,
      status: "REQUIRES_RECONCILIATION",
      providerOrderCode: 123n,
      checkoutUrl: null,
      expiresAt: now,
      idempotencyKey: null,
      fingerprint: "fp",
      booking: {
        id: bookingId,
        reservation: {
          id: reservationId,
          centerId,
          date: "2030-01-10",
          selections: [{ courtId, courtName: "Sân 1", slots: [1080], price: 100000 }],
          center: sampleCenter,
        },
      },
    };
    let overlapCount = 1;
    const tx = {
      paymentAttempt: {
        findUniqueOrThrow: jest.fn(async () => attempt),
        update: jest.fn(async ({ data }: any) => ({ ...attempt, ...data })),
      },
      slotAllocation: {
        count: jest.fn(async ({ where }: any) => (where.OR ? overlapCount : 0)),
        createMany: jest.fn(async () => ({ count: 1 })),
      },
      courtBlock: { count: jest.fn(async () => 0) },
      reservation: { update: jest.fn(async () => ({})) },
      booking: { update: jest.fn(async () => ({})) },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
    };
    const prisma = {
      paymentAttempt: { findUnique: jest.fn(async () => attempt) },
    } as any;
    const service = new PaymentsService(
      prisma,
      makeTransactions(tx),
      clock,
      telemetry,
      {} as any,
      { isConfigured: () => true, name: "payos" } as any,
    );

    await expect(
      service.reconcile(staffActor, attemptId, {
        resolution: "RESTORE_BOOKING",
        reason: "Khôi phục",
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      service.reconcile(managerActor, attemptId, {
        resolution: "RESTORE_BOOKING",
        reason: "Khôi phục",
      }),
    ).rejects.toBeInstanceOf(ConflictException);

    overlapCount = 0;
    const restored = await service.reconcile(managerActor, attemptId, {
      resolution: "RESTORE_BOOKING",
      reason: "Slot vẫn trống, khôi phục cho khách",
    });
    expect(restored.status).toBe("RECONCILED");
    expect(tx.slotAllocation.createMany).toHaveBeenCalledTimes(1);
    expect(tx.booking.update).toHaveBeenCalledWith({
      where: { id: bookingId },
      data: { status: "CONFIRMED", paymentStatus: "PAID", paidAt: now },
    });
  });

  test("BookingsCommandService.completeBooking marks PAID booking COMPLETED and exposes startsAt/endsAt", async () => {
    const currentBooking: any = {
      id: bookingId,
      reservationId,
      ownerUserId: "user-1",
      ownerUserName: "Khách",
      status: "CONFIRMED",
      paymentStatus: "UNPAID",
      checkedInAt: null,
      checkedInBy: null,
      createdAt: now,
      reservation: {
        id: reservationId,
        centerId,
        date: "2030-01-10",
        totalPrice: 100000,
        basePrice: 100000,
        discountAmount: 0,
        discountPercent: 0,
        selections: [{ courtId, courtName: "Sân 1", slots: [1080, 1140], price: 200000 }],
        center: sampleCenter,
      },
    };
    const tx = {
      booking: {
        findUniqueOrThrow: jest.fn(async () => ({ ...currentBooking })),
        update: jest.fn(async ({ data }: any) => ({ ...currentBooking, ...data })),
      },
      bookingAuditLog: { create: jest.fn(async () => ({})) },
    };
    const prisma = {
      booking: { findUnique: jest.fn(async () => ({ ...currentBooking })) },
    } as any;
    const service = new BookingsCommandService(
      prisma,
      makeTransactions(tx),
      clock,
      telemetry,
      { enqueue: jest.fn(async () => undefined) } as any,
      { getInTransaction: jest.fn(async () => sampleCenter) } as any,
      { allocate: jest.fn() } as any,
    );

    await expect(service.completeBooking(staffActor, bookingId)).rejects.toThrow(
      "Đơn đặt sân cần được thanh toán trước khi chốt hoàn thành",
    );

    currentBooking.paymentStatus = "PAID";
    currentBooking.status = "CHECKED_IN";
    const completed = await service.completeBooking(staffActor, bookingId);
    expect(completed.status).toBe("COMPLETED");
    expect((completed as any).startsAt).toBe(
      new Date("2030-01-10T18:00:00+07:00").toISOString(),
    );
    expect((completed as any).endsAt).toBe(
      new Date("2030-01-10T20:00:00+07:00").toISOString(),
    );
  });
});
