import {
  earliestStartMinute,
  effectivePassStatus,
  passEligibilityReasons,
  passExpiresAt,
} from "../../src/common/domain/pass";

const selections = [
  { courtId: "c2", slots: [1080, 1140] },
  { courtId: "c1", slots: [1020] },
];

describe("pass expiry (D6)", () => {
  test("uses the earliest slot across courts", () => {
    expect(earliestStartMinute(selections)).toBe(1020);
    expect(earliestStartMinute([])).toBeNull();
    expect(earliestStartMinute([{ slots: [-60, 1440, 1.5] }])).toBeNull();
    expect(earliestStartMinute("bad")).toBeNull();
  });

  test("is start − 60 minutes in Asia/Ho_Chi_Minh, independent of server TZ", () => {
    // 17:00 VN on 2030-01-08 = 10:00Z; cutoff 16:00 VN = 09:00Z.
    expect(passExpiresAt("2030-01-08", selections)?.toISOString()).toBe(
      "2030-01-08T09:00:00.000Z",
    );
    // 00:00 VN slot closes 23:00 VN of the previous day.
    expect(passExpiresAt("2030-01-08", [{ slots: [0] }])?.toISOString()).toBe(
      "2030-01-07T16:00:00.000Z",
    );
    expect(passExpiresAt("2030-01-08", [])).toBeNull();
  });
});

describe("pass eligibility", () => {
  const base = {
    actorUserId: "seller",
    ownerUserId: "seller",
    bookingStatus: "CONFIRMED",
    date: "2030-01-08",
    selections,
    hasActivePost: false,
    now: new Date("2030-01-08T08:59:59.999Z"),
  };

  test("eligible before the cutoff", () => {
    expect(passEligibilityReasons(base)).toEqual([]);
  });

  test("non-owner only learns NOT_OWNER", () => {
    expect(
      passEligibilityReasons({
        ...base,
        actorUserId: "other",
        bookingStatus: "CANCELLED",
        hasActivePost: true,
      }),
    ).toEqual(["NOT_OWNER"]);
  });

  test("collects every applicable reason", () => {
    expect(
      passEligibilityReasons({
        ...base,
        bookingStatus: "CANCELLED",
        hasActivePost: true,
        now: new Date("2030-01-08T09:00:00.000Z"),
      }),
    ).toEqual(["BOOKING_NOT_CONFIRMED", "BOOKING_STARTED", "POST_EXISTS"]);
  });

  test("never reports PAYMENT_NOT_SETTLED before payment cutover (D3)", () => {
    expect(passEligibilityReasons(base)).not.toContain("PAYMENT_NOT_SETTLED");
  });
});

describe("effectivePassStatus", () => {
  const expiresAt = new Date("2030-01-08T02:00:00Z");
  it("reports ACTIVE past the cutoff as EXPIRED and leaves other states", () => {
    expect(
      effectivePassStatus(
        { status: "ACTIVE", expiresAt },
        new Date("2030-01-08T01:59:59Z"),
      ),
    ).toBe("ACTIVE");
    expect(
      effectivePassStatus({ status: "ACTIVE", expiresAt }, expiresAt),
    ).toBe("EXPIRED");
    for (const status of ["SOLD", "CANCELLED", "EXPIRED"])
      expect(
        effectivePassStatus({ status, expiresAt }, new Date("2031-01-01Z")),
      ).toBe(status);
  });
});
