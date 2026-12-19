import { describe, it, expect, vi } from "vitest";
import { BookingAdapter } from "../../src/modules/booking/booking-adapter";
import { CenterAdapter } from "../../src/modules/centers/center-adapter";
import {
  calendarDate,
  explicitFixed,
  hhmm,
  hours,
  pricingBands,
  listQuery,
} from "../../src/modules/booking/legacy-mappers";
const court = "22222222-2222-4222-8222-222222222221",
  center = "11111111-1111-4111-8111-111111111111";
describe("legacy adapters", () => {
  it("converts legacy hour slots and validates duplicates/bounds", () => {
    expect(hours([18, 17])).toEqual([1020, 1080]);
    expect(() => hours([17, 17])).toThrow();
    expect(() => hours([24])).toThrow();
  });
  it("keeps Vietnam dates when legacy clients send ISO timestamps", () => {
    expect(calendarDate("2030-01-06T17:00:00Z")).toBe("2030-01-07");
    expect(() => calendarDate("2030-02-30")).toThrow();
    expect(() => calendarDate("January 7 2030")).toThrow();
  });
  it("keeps distinct court/hour selections per fixed occurrence", () => {
    const data = explicitFixed({
      centerId: center,
      userId: "customer",
      userName: "Khách",
      bookings: [
        { date: "2030-01-08", courtId: court, timeslots: [18] },
        { date: "2030-01-07", courtId: court, timeslots: [17] },
      ],
    });
    expect(data.occurrences.map((x) => x.selections[0].slots)).toEqual([
      [1020],
      [1080],
    ]);
    expect(data.weekdays).toEqual([1, 2]);
  });
  it("rejects duplicate court rows instead of silently dropping an occurrence", () => {
    const row = { date: "2030-01-07", courtId: court, timeslots: [17] };
    expect(() =>
      explicitFixed({
        centerId: center,
        userId: "c",
        userName: "C",
        bookings: [row, row],
      }),
    ).toThrow();
  });
  it("maps pricing bands and legacy admin filters", () => {
    expect(
      pricingBands({
        weekday: [{ startTime: "05:00", endTime: "24:00", price: 0 }],
      }),
    ).toEqual([
      {
        dayType: "WEEKDAY",
        startMinute: 300,
        endMinute: 1440,
        pricePerHour: 0,
      },
    ]);
    expect(listQuery({ status: "paid", type: "monthly" })).toContain(
      "type=FIXED",
    );
    expect(listQuery({ status: "pending" })).toBeNull();
  });
  it("supports 30-minute slot granularity in hours, hhmm, BookingAdapter.mapping, and CenterAdapter", async () => {
    expect(hours([7.5, 7])).toEqual([420, 450]);
    expect(hhmm(450)).toBe("07:30");

    const core = {
      call: vi.fn(async (_req: any, path: string) => {
        if (path.includes("/availability")) {
          return {
            slotGranularity: 30,
            courts: [
              {
                id: court,
                slots: [
                  { minute: 300, state: "AVAILABLE" },
                  { minute: 330, state: "BOOKED" },
                ],
              },
            ],
          };
        }
        return {
          id: center,
          name: "Center 30",
          address: "18 Duy Tân",
          phone: "0901234567",
          description: "",
          facilities: [],
          googleMapUrl: null,
          isActive: true,
          managerId: "mgr-1",
          slotGranularity: 30,
          courts: [{ id: court, name: "Sân 1", surface: "thảm", isActive: true }],
          pricing: [],
        };
      }),
    } as any;

    const bookingAdapter = new BookingAdapter(core);
    const mapped = await bookingAdapter.mapping({
      query: { centerId: center, date: "2030-01-08" },
    } as any);
    expect(mapped.slotGranularity).toBe(30);
    expect(mapped.mapping[court]).toHaveLength(38);
    expect(mapped.mapping[court][0]).toBe("trống");
    expect(mapped.mapping[court][1]).toEqual({ status: "đã đặt" });

    const centerAdapter = new CenterAdapter(core);
    const created = await centerAdapter.create(
      { actor: { userId: "mgr-1", role: "center_manager" } } as any,
      { name: "Center 30", address: "18 Duy Tân", phone: "0901234567", slotGranularity: 30 },
    );
    expect(created.slotGranularity).toBe(30);
    expect(core.call).toHaveBeenLastCalledWith(
      expect.anything(),
      "/api/v1/centers",
      "POST",
      expect.objectContaining({ slotGranularity: 30 }),
    );
  });

  it("hydrates static paths and storage UUIDs for center logoUrl and imageUrlList cleanly", async () => {
    const fileUuid = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const logoUuid = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const core = {
      call: vi.fn(async () => ({
        total: 2,
        items: [
          {
            id: center,
            name: "Static Center",
            address: "18 Duy Tân",
            phone: "0901234567",
            description: "",
            facilities: [],
            googleMapUrl: null,
            isActive: true,
            managerId: "mgr-1",
            slotGranularity: 60,
            logoFileId: "/images/partners/yonex.jpg",
            imageFileIds: ["/images/center1.jpg", "/images/center1-1.jpg"],
            courts: [],
            pricing: [],
          },
          {
            id: "11111111-1111-4111-8111-111111111112",
            name: "Uploaded Center",
            address: "85 Lê Văn Lương",
            phone: "0901234568",
            description: "",
            facilities: [],
            googleMapUrl: null,
            isActive: true,
            managerId: "mgr-2",
            slotGranularity: 30,
            logoFileId: logoUuid,
            imageFileIds: [fileUuid],
            courts: [],
            pricing: [],
          },
        ],
      })),
    } as any;

    const transport = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        items: [
          { id: logoUuid, url: "https://s3.badminton.local/logo.png" },
          { id: fileUuid, url: "https://s3.badminton.local/court.jpg" },
        ],
      }),
    })) as any;

    const adapter = new CenterAdapter(core, { url: "http://storage:3000", transport });
    const res = await adapter.centers({ headers: {} } as any);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(
      "http://storage:3000/api/v1/files/public-urls",
      expect.objectContaining({ method: "POST" }),
    );
    expect(res[0].logoUrl).toBe("/images/partners/yonex.jpg");
    expect(res[0].imageUrlList).toEqual(["/images/center1.jpg", "/images/center1-1.jpg"]);
    expect(res[1].logoUrl).toBe("https://s3.badminton.local/logo.png");
    expect(res[1].imageUrlList).toEqual(["https://s3.badminton.local/court.jpg"]);

    const failingAdapter = new CenterAdapter(core, {
      url: "http://storage:3000",
      transport: vi.fn(async () => {
        throw new Error("storage unreachable");
      }) as any,
    });
    const degraded = await failingAdapter.centers({ headers: {} } as any);
    expect(degraded[0].imageUrlList).toEqual(["/images/center1.jpg", "/images/center1-1.jpg"]);
    expect(degraded[1].imageUrlList).toEqual([]);
  });

  it("hydrates active and locked managers for super_admin only and fails open", async () => {
    const mgrActive = "f1f58c68-d261-43c7-8e95-845000866411";
    const mgrLocked = "f1f58c68-d261-43c7-8e95-845000866412";
    const core = {
      call: vi.fn(async () => ({
        total: 2,
        items: [
          {
            id: center,
            name: "Active Manager Center",
            address: "18 Duy Tân",
            phone: "0901234567",
            description: "",
            facilities: [],
            googleMapUrl: null,
            isActive: true,
            managerId: mgrActive,
            slotGranularity: 60,
            courts: [],
            pricing: [],
          },
          {
            id: "11111111-1111-4111-8111-111111111112",
            name: "Locked Manager Center",
            address: "85 Lê Văn Lương",
            phone: "0901234568",
            description: "",
            facilities: [],
            googleMapUrl: null,
            isActive: true,
            managerId: mgrLocked,
            slotGranularity: 60,
            courts: [],
            pricing: [],
          },
        ],
      })),
    } as any;

    const identityTransport = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        total: 2,
        users: [
          {
            userId: mgrActive,
            name: "Chủ Sân Cầu Giấy",
            email: "manager@badminton.local",
            isActive: true,
          },
          {
            userId: mgrLocked,
            name: "Chủ Sân Đã Khóa",
            email: "locked@badminton.local",
            isActive: false,
          },
        ],
      }),
    })) as any;

    const adapter = new CenterAdapter(core, undefined, {
      url: "http://identity:8084",
      transport: identityTransport,
    });

    // 1. super_admin hydrates both active and locked managers
    const adminRes = await adapter.centers({
      actor: { userId: "admin-1", role: "super_admin" },
      headers: { authorization: "Bearer admin-token" },
    } as any);
    expect(identityTransport).toHaveBeenCalledTimes(1);
    expect(identityTransport).toHaveBeenCalledWith(
      "http://identity:8084/api/v1/users?role=center_manager&limit=100&offset=0",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ Authorization: "Bearer admin-token" }),
      }),
    );
    expect(adminRes[0].manager).toEqual({
      userId: mgrActive,
      name: "Chủ Sân Cầu Giấy",
      email: "manager@badminton.local",
      isActive: true,
    });
    expect(adminRes[1].manager).toEqual({
      userId: mgrLocked,
      name: "Chủ Sân Đã Khóa",
      email: "locked@badminton.local",
      isActive: false,
    });

    // 2. Anonymous / regular user skips identity lookup and keeps manager: null
    identityTransport.mockClear();
    const anonRes = await adapter.centers({ headers: {} } as any);
    expect(identityTransport).not.toHaveBeenCalled();
    expect(anonRes[0].manager).toBeNull();
    expect(anonRes[1].manager).toBeNull();

    const userRes = await adapter.centers({
      actor: { userId: "user-1", role: "user" },
      headers: { authorization: "Bearer user-token" },
    } as any);
    expect(identityTransport).not.toHaveBeenCalled();
    expect(userRes[0].manager).toBeNull();

    // 3. Identity failure fails open
    const failingIdentity = new CenterAdapter(core, undefined, {
      url: "http://identity:8084",
      transport: vi.fn(async () => {
        throw new Error("identity unreachable");
      }) as any,
    });
    const degraded = await failingIdentity.centers({
      actor: { userId: "admin-1", role: "super_admin" },
      headers: { authorization: "Bearer admin-token" },
    } as any);
    expect(degraded).toHaveLength(2);
    expect(degraded[0].manager).toBeNull();
    expect(degraded[1].manager).toBeNull();
  });
});
