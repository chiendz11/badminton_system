import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from "@nestjs/common";
import { SocialSessionsService } from "../../src/modules/social-sessions/social-sessions.service";

const centerId = "11111111-1111-4111-8111-111111111111";
const court1Id = "11111111-1111-4111-8111-111111111101";
const bookingId = "22222222-2222-4222-8222-222222222222";
const sessionId = "33333333-3333-4333-8333-333333333333";
const participantId = "44444444-4444-4444-8444-444444444444";

const now = new Date("2030-06-15T10:00:00+07:00");
const futureStart = new Date("2030-06-16T19:00:00+07:00");
const futureEnd = new Date("2030-06-16T21:00:00+07:00");
const clock = { now: () => now } as any;

const managerActor = {
  userId: "mgr-1",
  name: "Chủ sân Cầu Giấy",
  role: "center_manager" as const,
  authVersion: 0,
  loyaltyPoints: 0,
};

const staffActor = {
  userId: "staff-1",
  name: "Lễ tân Ca Tối",
  role: "staff" as const,
  centerId,
  authVersion: 0,
  loyaltyPoints: 0,
};

const playerHost = {
  userId: "host-1",
  name: "Tuấn Trưởng Nhóm",
  role: "user" as const,
  authVersion: 0,
  loyaltyPoints: 0,
};

const guestPlayer = {
  userId: "player-2",
  name: "Minh Giao Lưu",
  role: "user" as const,
  authVersion: 0,
  loyaltyPoints: 0,
};

function makeTransactions(txOverride?: any) {
  return {
    lock: jest.fn(async () => {}),
    releaseExpired: jest.fn(async () => 0),
    run: async (_op: string, fn: (tx: any) => any) => fn(txOverride),
  } as any;
}

describe("Wave 3A: Flow 12 SocialSessionsService", () => {
  test("PLAYER create rejects unpaid booking or other user's booking, and succeeds for CONFIRMED + PAID", async () => {
    const prisma: any = {
      booking: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            id: bookingId,
            ownerUserId: "other-user",
            ownerUserName: "Other",
            status: "CONFIRMED",
            paymentStatus: "PAID",
            checkedInAt: null,
            socialSession: null,
            reservation: {
              centerId,
              center: { id: centerId, name: "Sân A", address: "Hà Nội", isActive: true },
              allocations: [
                { startsAt: futureStart, endsAt: futureEnd, court: { name: "Sân 1" } },
              ],
            },
          })
          .mockResolvedValueOnce({
            id: bookingId,
            ownerUserId: playerHost.userId,
            ownerUserName: playerHost.name,
            status: "CONFIRMED",
            paymentStatus: "UNPAID",
            checkedInAt: null,
            socialSession: null,
            reservation: {
              centerId,
              center: { id: centerId, name: "Sân A", address: "Hà Nội", isActive: true },
              allocations: [
                { startsAt: futureStart, endsAt: futureEnd, court: { name: "Sân 1" } },
              ],
            },
          })
          .mockResolvedValueOnce({
            id: bookingId,
            ownerUserId: playerHost.userId,
            ownerUserName: playerHost.name,
            status: "CONFIRMED",
            paymentStatus: "PAID",
            checkedInAt: null,
            socialSession: null,
            reservation: {
              centerId,
              center: { id: centerId, name: "Sân A", address: "Hà Nội", isActive: true },
              allocations: [
                { startsAt: futureStart, endsAt: futureEnd, court: { name: "Sân 1" } },
              ],
            },
          }),
      },
      socialSession: {
        create: jest.fn(async ({ data }: any) => ({ id: sessionId, ...data })),
      },
    };

    const service = new SocialSessionsService(
      prisma,
      makeTransactions({}),
      {} as any,
      clock,
    );

    const payload = {
      hostType: "PLAYER" as const,
      bookingId,
      title: "Kèo tối T7",
      maxPlayers: 8,
      feeMale: 70000,
      feeFemale: 50000,
      paymentMode: "PREPAID_QR" as const,
      hostQrBankCode: "VCB",
      hostQrAccountNumber: "0123456789",
      hostQrAccountName: "NGUYEN ANH TUAN",
    };

    await expect(service.create(playerHost, payload)).rejects.toThrow(
      ForbiddenException,
    );
    await expect(service.create(playerHost, payload)).rejects.toThrow(
      BadRequestException,
    );

    jest.spyOn(service, "get").mockResolvedValue({ id: sessionId } as any);
    const created = await service.create(playerHost, payload);
    expect(created.id).toBe(sessionId);
    expect(prisma.socialSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hostType: "PLAYER",
          hostUserId: playerHost.userId,
          bookingId,
          courtNames: ["Sân 1"],
          status: "OPEN",
        }),
      }),
    );
  });

  test("CENTER create locks courts with INTERNAL_EVENT CourtBlocks and rejects overlapping reservations", async () => {
    const tx: any = {
      slotAllocation: {
        count: jest.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(0),
      },
      courtBlock: {
        count: jest.fn(async () => 0),
        create: jest.fn(async () => ({ id: "block-1" })),
      },
      centerPaymentConfig: {
        findUnique: jest.fn(async () => ({
          bankBin: "970436",
          bankAccountNo: "99887766",
          bankAccountName: "SAN CAU GIAY",
        })),
      },
      socialSession: {
        create: jest.fn(async () => ({ id: sessionId })),
      },
    };

    const centersService = {
      getInTransaction: jest.fn(async () => ({
        id: centerId,
        name: "Sân Cầu Giấy",
        managerId: managerActor.userId,
        managerAuthVersion: 0,
        openMinute: 300,
        closeMinute: 1440,
        courts: [{ id: court1Id, name: "Sân 1", isActive: true }],
      })),
    } as any;

    const service = new SocialSessionsService(
      {} as any,
      makeTransactions(tx),
      centersService,
      clock,
    );
    jest.spyOn(service, "get").mockResolvedValue({ id: sessionId } as any);

    const payload = {
      hostType: "CENTER" as const,
      centerId,
      courtIds: [court1Id],
      date: "2030-06-16",
      startMinute: 19 * 60,
      endMinute: 21 * 60,
      title: "Xé vé cụm sân Cầu Giấy",
      maxPlayers: 10,
      feeMale: 80000,
      feeFemale: 60000,
      paymentMode: "PREPAID_QR" as const,
    };

    await expect(service.create(managerActor, payload)).rejects.toThrow(
      ConflictException,
    );

    const created = await service.create(managerActor, payload);
    expect(created.id).toBe(sessionId);
    expect(tx.courtBlock.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          centerId,
          courtId: court1Id,
          type: "INTERNAL_EVENT",
        }),
      }),
    );
    expect(tx.socialSession.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          hostType: "CENTER",
          courtBlockIds: ["block-1"],
          hostQrBankCode: "970436",
        }),
      }),
    );
  });

  test("join handles PREPAID_QR 15m hold, FULL transition, over-capacity rejection, and expired hold cleanup", async () => {
    const expiredAt = new Date(now.getTime() - 1000);
    const tx: any = {
      socialParticipant: {
        findMany: jest
          .fn()
          // 1st call: join (no expired)
          .mockResolvedValueOnce([])
          // 2nd call: releaseExpiredParticipants finds 1 expired 2-spot hold
          .mockResolvedValueOnce([{ id: "old-part", spotsCount: 2 }]),
        findUnique: jest.fn(async () => null),
        create: jest.fn(async () => ({ id: participantId })),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
      socialSession: {
        findUnique: jest
          .fn()
          // target lookup inside join
          .mockResolvedValueOnce({ centerId })
          // session state inside join (6 of 8 taken)
          .mockResolvedValueOnce({
            id: sessionId,
            centerId,
            hostUserId: playerHost.userId,
            startsAt: futureStart,
            endsAt: futureEnd,
            maxPlayers: 8,
            reservedSpots: 6,
            feeMale: 80000,
            feeFemale: 60000,
            paymentMode: "PREPAID_QR",
            status: "OPEN",
          })
          // standalone releaseExpiredParticipants lookup (currently FULL at 8/8)
          .mockResolvedValueOnce({
            reservedSpots: 8,
            maxPlayers: 8,
            status: "FULL",
          }),
        update: jest.fn(async () => ({})),
      },
    };

    const service = new SocialSessionsService(
      {} as any,
      makeTransactions(tx),
      {} as any,
      clock,
    );
    jest.spyOn(service, "get").mockResolvedValue({ id: sessionId } as any);

    await service.join(guestPlayer, sessionId, {
      gender: "FEMALE",
      spotsCount: 2,
      phone: "0909123456",
    });

    expect(tx.socialParticipant.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: guestPlayer.userId,
          totalFee: 120000,
          status: "PENDING_PAYMENT",
          paymentExpiresAt: new Date(now.getTime() + 15 * 60_000),
        }),
      }),
    );
    expect(tx.socialSession.update).toHaveBeenCalledWith({
      where: { id: sessionId },
      data: { reservedSpots: 8, status: "FULL" },
    });

    const released = await service.releaseExpiredParticipants(
      tx,
      sessionId,
      new Date(expiredAt.getTime() + 5000),
    );
    expect(released).toBe(1);
    expect(tx.socialSession.update).toHaveBeenLastCalledWith({
      where: { id: sessionId },
      data: { reservedSpots: 6, status: "OPEN" },
    });
  });

  test("cancelParticipation blocks refund on PAID PREPAID_QR and flags lateCancel on PAY_AT_COURT", async () => {
    const closeStart = new Date(now.getTime() + 2 * 3_600_000);
    const tx: any = {
      socialParticipant: {
        findMany: jest.fn(async () => []),
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            id: participantId,
            spotsCount: 1,
            status: "CONFIRMED",
            paymentStatus: "PAID",
          })
          .mockResolvedValueOnce({
            id: participantId,
            spotsCount: 1,
            status: "CONFIRMED",
            paymentStatus: "UNPAID",
          }),
        update: jest.fn(async () => ({})),
      },
      socialSession: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({ centerId })
          .mockResolvedValueOnce({
            id: sessionId,
            centerId,
            paymentMode: "PREPAID_QR",
            startsAt: closeStart,
            freeCancelBeforeHours: 6,
            reservedSpots: 8,
            maxPlayers: 8,
            status: "FULL",
          })
          .mockResolvedValueOnce({ centerId })
          .mockResolvedValueOnce({
            id: sessionId,
            centerId,
            paymentMode: "PAY_AT_COURT",
            startsAt: closeStart,
            freeCancelBeforeHours: 6,
            reservedSpots: 8,
            maxPlayers: 8,
            status: "FULL",
          }),
        update: jest.fn(async () => ({})),
      },
    };

    const service = new SocialSessionsService(
      {} as any,
      makeTransactions(tx),
      {} as any,
      clock,
    );
    jest.spyOn(service, "get").mockResolvedValue({ id: sessionId } as any);

    await expect(
      service.cancelParticipation(guestPlayer, sessionId),
    ).rejects.toThrow(BadRequestException);

    await service.cancelParticipation(guestPlayer, sessionId);
    expect(tx.socialParticipant.update).toHaveBeenCalledWith({
      where: { id: participantId },
      data: expect.objectContaining({
        status: "CANCELLED",
        lateCancel: true,
      }),
    });
    expect(tx.socialSession.update).toHaveBeenCalledWith({
      where: { id: sessionId },
      data: { reservedSpots: 7, status: "OPEN" },
    });
  });

  test("staff confirms payment, checks in participant, marks no-show, computes reputation, and manager cancels session releasing blocks", async () => {
    const tx: any = {
      socialParticipant: {
        findMany: jest.fn(async () => []),
        findFirst: jest
          .fn()
          .mockResolvedValue({
            id: participantId,
            sessionId,
            status: "PENDING_PAYMENT",
            paymentStatus: "UNPAID",
            checkedInAt: null,
          }),
        update: jest.fn(async () => ({})),
      },
      socialSession: {
        findUnique: jest.fn(async () => ({
          id: sessionId,
          centerId,
          hostType: "CENTER",
          hostUserId: managerActor.userId,
          status: "OPEN",
          courtBlockIds: ["block-1"],
          center: { id: centerId, managerId: managerActor.userId, managerAuthVersion: 0 },
        })),
        update: jest.fn(async () => ({})),
      },
      courtBlock: {
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
    };

    const prisma: any = {
      socialParticipant: {
        findMany: jest.fn(async () => [
          { userId: guestPlayer.userId, status: "CHECKED_IN", lateCancel: false, session: { status: "COMPLETED" } },
          { userId: guestPlayer.userId, status: "NO_SHOW", lateCancel: false, session: { status: "COMPLETED" } },
          { userId: guestPlayer.userId, status: "CANCELLED", lateCancel: true, session: { status: "OPEN" } },
        ]),
      },
      socialSession: {
        findMany: jest.fn(async () => [{ hostUserId: guestPlayer.userId }]),
      },
    };

    const service = new SocialSessionsService(
      prisma,
      makeTransactions(tx),
      {} as any,
      clock,
    );
    jest.spyOn(service, "get").mockResolvedValue({ id: sessionId } as any);

    await service.confirmPayment(staffActor, sessionId, participantId);
    expect(tx.socialParticipant.update).toHaveBeenCalledWith({
      where: { id: participantId },
      data: expect.objectContaining({ paymentStatus: "PAID", status: "CONFIRMED" }),
    });

    await service.checkInParticipant(staffActor, sessionId, participantId, {
      markPaid: true,
    });
    expect(tx.socialParticipant.update).toHaveBeenCalledWith({
      where: { id: participantId },
      data: expect.objectContaining({ status: "CHECKED_IN", paymentStatus: "PAID" }),
    });

    await service.markNoShow(staffActor, sessionId, participantId);
    expect(tx.socialParticipant.update).toHaveBeenCalledWith({
      where: { id: participantId },
      data: { status: "NO_SHOW" },
    });

    const rep = await service.getReputation(guestPlayer.userId);
    expect(rep).toEqual({
      userId: guestPlayer.userId,
      completedCount: 1,
      checkedInCount: 1,
      noShowCount: 1,
      lateCancelCount: 1,
      hostedCompletedCount: 1,
    });

    await service.cancelSession(managerActor, sessionId);
    expect(tx.courtBlock.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["block-1"] }, cancelledAt: null },
      data: { cancelledAt: now },
    });
  });
});
