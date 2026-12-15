import { ConflictException, HttpException } from "@nestjs/common";
import type { PricingBand } from "@badminton/booking-contracts";
import { quoteSlots } from "../../src/common/domain/booking-quote";
import { slotTime } from "../../src/common/domain/calendar";
import { slotPrice } from "../../src/common/domain/pricing";
import { AvailabilityService } from "../../src/modules/availability/availability.service";
import { SlotAllocationService } from "../../src/modules/availability/slot-allocation.service";
import { CentersService } from "../../src/modules/centers/centers.service";
import { ReservationsService } from "../../src/modules/reservations/reservations.service";

const centerId = "11111111-1111-4111-8111-111111111111";
const courtId = "22222222-2222-4222-8222-222222222222";
const bands: PricingBand[] = [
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
];

const actor = {
  userId: "user-1",
  name: "Khách Test",
  role: "user" as const,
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

function makeTelemetry() {
  return {
    context: { getStore: () => ({ requestId: "req-1" }) },
    event: jest.fn(),
    logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
    metrics: {
      conflicts: { inc: jest.fn() },
      transactions: { startTimer: () => jest.fn() },
    },
  } as any;
}

describe("slotGranularity (30 | 60)", () => {
  test("slotPrice scales hourly price to 30-minute slots cleanly", () => {
    expect(slotPrice(bands, "2030-01-08", 600, 60)).toBe(100_000);
    expect(slotPrice(bands, "2030-01-08", 630, 30)).toBe(50_000);
    expect(slotPrice(bands, "2030-01-12", 630, 30)).toBe(60_000);
  });

  test("quoteSlots accepts :30 slots when center uses 30m and rejects :30 when center uses 60m", () => {
    const now = new Date("2030-01-07T00:00:00Z");
    const center30 = {
      isActive: true,
      openMinute: 300,
      closeMinute: 1440,
      slotGranularity: 30,
      courts: [{ id: courtId, name: "Sân 1", isActive: true }],
      pricing: bands,
    };
    const quoted = quoteSlots(center30, now, "2030-01-08", [
      { courtId, slots: [600, 630] },
    ]);
    expect(quoted[0].price).toBe(100_000);

    const center60 = { ...center30, slotGranularity: 60 };
    expect(() =>
      quoteSlots(center60, now, "2030-01-08", [{ courtId, slots: [630] }]),
    ).toThrow();
  });

  test("AvailabilityService emits 38 slots for 30m center and marks multi-slot blocks/allocations occupied", async () => {
    const now = new Date("2030-01-07T00:00:00Z");
    const prisma = {
      slotAllocation: {
        findMany: jest.fn(async () => [
          {
            courtId,
            startsAt: slotTime("2030-01-08", 600),
            endsAt: slotTime("2030-01-08", 660),
            reservation: { status: "CONFIRMED" },
          },
        ]),
      },
      courtBlock: {
        findMany: jest.fn(async () => [
          {
            courtId,
            startsAt: slotTime("2030-01-08", 720),
            endsAt: slotTime("2030-01-08", 780),
          },
        ]),
      },
    } as any;
    const centers = {
      center: jest.fn(async () => ({
        id: centerId,
        isActive: true,
        openMinute: 300,
        closeMinute: 1440,
        slotGranularity: 30,
        courts: [{ id: courtId, name: "Sân 1", isActive: true }],
        pricing: bands,
      })),
    } as any;

    const svc = new AvailabilityService(prisma, { now: () => now } as any, centers);
    const res = await svc.availability(centerId, "2030-01-08");
    expect(res.slotGranularity).toBe(30);
    expect(res.courts[0].slots).toHaveLength(38);
    expect(
      res.courts[0].slots.find((s) => s.minute === 600)?.state,
    ).toBe("BOOKED");
    expect(
      res.courts[0].slots.find((s) => s.minute === 630)?.state,
    ).toBe("BOOKED");
    expect(
      res.courts[0].slots.find((s) => s.minute === 720)?.state,
    ).toBe("BLOCKED");
    expect(
      res.courts[0].slots.find((s) => s.minute === 750)?.state,
    ).toBe("BLOCKED");
    expect(res.courts[0].slots.find((s) => s.minute === 660)?.price).toBe(
      50_000,
    );
  });

  test("SlotAllocationService writes 30m endsAt when slotGranularity=30", async () => {
    const createMany = jest.fn(async () => ({ count: 1 }));
    const tx = {
      slotAllocation: {
        count: jest.fn(async () => 0),
        createMany,
      },
      courtBlock: {
        count: jest.fn(async () => 0),
      },
    } as any;
    const svc = new SlotAllocationService(makeTelemetry());
    await svc.allocate(
      tx,
      { id: "res-1", date: "2030-01-08" } as any,
      [{ courtId, courtName: "Sân 1", slots: [630], price: 50_000 }],
      30,
    );
    expect(createMany).toHaveBeenCalledWith({
      data: [
        {
          courtId,
          reservationId: "res-1",
          startsAt: slotTime("2030-01-08", 630),
          endsAt: slotTime("2030-01-08", 660),
        },
      ],
    });
  });

  test("CentersService.updateCenter prevents changing slotGranularity with future allocations", async () => {
    const tx = {
      slotAllocation: { count: jest.fn(async () => 1) },
      center: {
        findUnique: jest.fn(async () => ({
          id: centerId,
          managerId: "mgr-1",
          managerAuthVersion: 0,
          openMinute: 300,
          closeMinute: 1440,
          slotGranularity: 60,
          courts: [],
          pricing: bands,
        })),
      },
    } as any;
    const transactions = {
      run: jest.fn(async (_name: string, fn: any) => fn(tx)),
      lock: jest.fn(async () => undefined),
      releaseExpired: jest.fn(async () => undefined),
    } as any;
    const svc = new CentersService(
      {} as any,
      transactions,
      { now: () => new Date("2030-01-07T00:00:00Z") } as any,
      makeTelemetry(),
      {} as any,
      {} as any,
    );
    await expect(
      svc.updateCenter(managerActor, centerId, { slotGranularity: 30 }),
    ).rejects.toThrow(ConflictException);
  });
});

describe("Anti-Hold Abuse guards in ReservationsService", () => {
  function setupReserve(options: {
    now: Date;
    activeGlobal?: number;
    activePerCenter?: number;
    abandoned?: Array<{ createdAt: Date }>;
    burstCount?: number;
  }) {
    const telemetry = makeTelemetry();
    const reservationCreate = jest.fn(async ({ data }: any) => ({
      id: "res-new",
      ...data,
    }));
    const countMock = jest
      .fn()
      .mockResolvedValueOnce(options.activeGlobal ?? 0)
      .mockResolvedValueOnce(options.activePerCenter ?? 0)
      .mockResolvedValueOnce(options.burstCount ?? 0);
    const tx = {
      reservation: {
        findUnique: jest.fn(async () => null),
        count: countMock,
        findMany: jest.fn(async () => options.abandoned ?? []),
        create: reservationCreate,
      },
    } as any;
    const transactions = {
      run: jest.fn(async (_name: string, fn: any) => fn(tx)),
      lock: jest.fn(async () => undefined),
      releaseExpired: jest.fn(async () => undefined),
    } as any;
    const centers = {
      getInTransaction: jest.fn(async () => ({
        id: centerId,
        isActive: true,
        openMinute: 300,
        closeMinute: 1440,
        slotGranularity: 60,
        courts: [{ id: courtId, name: "Sân 1", isActive: true }],
        pricing: bands,
      })),
    } as any;
    const allocations = { allocate: jest.fn(async () => undefined) } as any;
    let currentNow = options.now;
    const svc = new ReservationsService(
      {} as any,
      transactions,
      { now: () => currentNow } as any,
      telemetry,
      centers,
      allocations,
    );
    return {
      svc,
      telemetry,
      reservationCreate,
      setNow: (d: Date) => {
        currentNow = d;
      },
    };
  }

  test("blocks with 429 during cooldown after 3 abandoned holds and allows once cooldown elapses", async () => {
    const t0 = new Date("2030-01-07T10:00:00Z");
    const { svc, telemetry } = setupReserve({
      now: new Date(t0.getTime() + 5 * 60_000),
      abandoned: [{ createdAt: t0 }, { createdAt: t0 }, { createdAt: t0 }],
    });
    await expect(
      svc.reserve(
        actor,
        { centerId, date: "2030-01-08", selections: [{ courtId, slots: [600] }] },
        "idem-key-1234",
      ),
    ).rejects.toThrow(HttpException);
    expect(telemetry.event).toHaveBeenCalledWith(
      "hold_abuse_blocked",
      expect.objectContaining({ reason: "abandoned_cooldown" }),
    );

    // After 15m cooldown elapses
    const afterCooldown = setupReserve({
      now: new Date(t0.getTime() + 16 * 60_000),
      abandoned: [{ createdAt: t0 }, { createdAt: t0 }, { createdAt: t0 }],
    });
    const res = await afterCooldown.svc.reserve(
      actor,
      { centerId, date: "2030-01-08", selections: [{ courtId, slots: [600] }] },
      "idem-key-1235",
    );
    expect(res.id).toBe("res-new");
  });

  test("enforces per-center active hold cap (3) and burst rate limit (8 in 10m)", async () => {
    const t0 = new Date("2030-01-07T10:00:00Z");
    const perCenter = setupReserve({
      now: t0,
      activeGlobal: 3,
      activePerCenter: 3,
    });
    await expect(
      perCenter.svc.reserve(
        actor,
        { centerId, date: "2030-01-08", selections: [{ courtId, slots: [600] }] },
        "idem-key-1236",
      ),
    ).rejects.toThrow(ConflictException);

    const burst = setupReserve({
      now: t0,
      activeGlobal: 1,
      activePerCenter: 1,
      abandoned: [],
      burstCount: 8,
    });
    await expect(
      burst.svc.reserve(
        actor,
        { centerId, date: "2030-01-08", selections: [{ courtId, slots: [600] }] },
        "idem-key-1237",
      ),
    ).rejects.toThrow(HttpException);
    expect(burst.telemetry.event).toHaveBeenCalledWith(
      "hold_abuse_blocked",
      expect.objectContaining({ reason: "burst_limit" }),
    );
  });
});
