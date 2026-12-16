import { z } from "zod";
import { GatewayError, assert } from "../../middleware/http-errors";
export const uuid = z.string().uuid();
export function id(value: unknown) {
  return uuid.parse(value);
}
export function calendarDate(value: unknown): string {
  assert(typeof value === "string", "Ngày không hợp lệ");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value))
    z.string().datetime({ offset: true }).parse(value);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? value
    : new Date(value).toLocaleDateString("en-CA", {
        timeZone: "Asia/Ho_Chi_Minh",
      });
  assert(
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(date + "T00:00:00Z")) &&
      new Date(date + "T00:00:00Z").toISOString().slice(0, 10) === date,
    "Ngày không hợp lệ",
  );
  return date;
}
export function plusDays(date: string, days: number) {
  return new Date(Date.parse(date + "T12:00:00Z") + days * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function hours(value: unknown) {
  return z
    .array(
      z
        .number()
        .finite()
        .min(5)
        .max(23.5)
        .refine(
          (hour) => Math.round(hour * 60) % 30 === 0,
          "Khung giờ phải chia hết cho 30 phút",
        ),
    )
    .min(1)
    .max(38)
    .refine(
      (a) => new Set(a.map((h) => Math.round(h * 60))).size === a.length,
      "Giờ không được trùng",
    )
    .parse(value)
    .map((hour) => Math.round(hour * 60))
    .sort((a, b) => a - b);
}
export function time(value: string) {
  const match = /^(\d{2}):(00)$/.exec(value);
  assert(match && Number(match[1]) <= 24, "Giờ phải là HH:00");
  return Number(match[1]) * 60;
}
export function hhmm(minute: number) {
  return (
    String(Math.floor(minute / 60)).padStart(2, "0") +
    ":" +
    String(minute % 60).padStart(2, "0")
  );
}
export function pricingBands(pricing: any) {
  return ["weekday", "weekend"].flatMap((day) =>
    (pricing[day] || []).map((band: any) => ({
      dayType: day === "weekday" ? "WEEKDAY" : "WEEKEND",
      startMinute: time(band.startTime),
      endMinute: time(band.endTime),
      pricePerHour: band.price ?? 0,
    })),
  );
}
export function centerView(center: any) {
  return {
    id: center.id,
    centerId: center.id,
    name: center.name,
    address: center.address,
    phone: center.phone,
    description: center.description,
    facilities: center.facilities,
    googleMapUrl: center.googleMapUrl,
    latitude: center.latitude ?? null,
    longitude: center.longitude ?? null,
    isActive: center.isActive,
    centerManagerId: center.managerId,
    slotGranularity: center.slotGranularity === 30 ? 30 : 60,
    totalCourts: center.courts.filter((court: any) => court.isActive).length,
    logoFileId: center.logoFileId,
    imageFileIds: center.imageFileIds || [],
    logoUrl: null,
    imageUrlList: [],
    avgRating: null,
    bookingCount: null,
    courts: center.courts
      .filter((court: any) => court.isActive)
      .map((court: any) => ({
        id: court.id,
        courtId: court.id,
        name: court.name,
        type: court.surface,
        isActive: court.isActive,
      })),
    pricing: {
      weekday: center.pricing
        .filter((band: any) => band.dayType === "WEEKDAY")
        .map((band: any) => ({
          startTime: hhmm(band.startMinute),
          endTime: hhmm(band.endMinute),
          price: band.pricePerHour,
        })),
      weekend: center.pricing
        .filter((band: any) => band.dayType === "WEEKEND")
        .map((band: any) => ({
          startTime: hhmm(band.startMinute),
          endTime: hhmm(band.endMinute),
          price: band.pricePerHour,
        })),
    },
  };
}
export function bookingView(booking: any) {
  const step = booking.slotGranularity === 30 ? 30 : 60;
  return {
    _id: booking.id,
    bookingId: booking.id,
    orderId: booking.id.slice(-6).toUpperCase(),
    centerId: booking.centerId,
    center: booking.centerName,
    slotGranularity: step,
    userId: booking.userId,
    userName: booking.userName,
    startsAt: new Date(
      Date.parse(booking.date + "T00:00:00+07:00") +
        Math.min(...booking.selections.flatMap((s: any) => s.slots)) * 60000,
    ).toISOString(),
    endsAt: new Date(
      Date.parse(booking.date + "T00:00:00+07:00") +
        (Math.max(...booking.selections.flatMap((s: any) => s.slots)) + step) *
          60000,
    ).toISOString(),
    bookDate: booking.date,
    date: booking.date,
    bookingStatus: booking.status.toLowerCase(),
    status: booking.status.toLowerCase(),
    bookingType: booking.type === "FIXED" ? "monthly" : "daily",
    ...(booking.channel ? { channel: booking.channel } : {}),
    ...(booking.guestPhone ? { guestPhone: booking.guestPhone } : {}),
    ...(booking.checkedInAt ? { checkedInAt: booking.checkedInAt } : {}),
    ...(booking.checkInNote ? { checkInNote: booking.checkInNote } : {}),
    ...(booking.noShowAt ? { noShowAt: booking.noShowAt } : {}),
    ...(booking.billImageFileId
      ? { billImageFileId: booking.billImageFileId }
      : {}),
    price: booking.totalPrice,
    createdAt: booking.createdAt,
    paymentMethod: "",
    paymentStatus: booking.paymentStatus,
    // Owner-only Core fields (GET /bookings/me): pass listing and resumable PayOS link.
    ...(booking.passPost !== undefined ? { passPost: booking.passPost } : {}),
    ...(booking.pendingPayment !== undefined
      ? { pendingPayment: booking.pendingPayment }
      : {}),
    courtBookingDetails: booking.selections.map((selection: any) => ({
      courtId: selection.courtId,
      courtName: selection.courtName,
      timeslots: selection.slots.map((minute: number) => minute / 60),
    })),
    court_time: booking.selections
      .map(
        (selection: any) =>
          selection.courtName +
          ": " +
          selection.slots
            .map((minute: number) => hhmm(minute) + "–" + hhmm(minute + step))
            .join(", "),
      )
      .join("\n"),
  };
}
export function page(query: any) {
  return z
    .object({
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(10),
    })
    .parse(query);
}
export function listQuery(query: any) {
  const params = new URLSearchParams(page(query) as any);
  if (query.centerId) params.set("centerId", id(query.centerId));
  if (query.date) params.set("date", calendarDate(query.date));
  for (const key of ["dateFrom", "dateTo"])
    if (query[key]) params.set(key, calendarDate(query[key]));
  if (query.search)
    params.set("search", z.string().max(100).parse(query.search));
  if (query.type) {
    assert(
      ["daily", "monthly", "fixed"].includes(query.type),
      "Loại booking không hợp lệ",
    );
    params.set("type", query.type === "daily" ? "DAILY" : "FIXED");
  }
  if (query.status) {
    assert(
      [
        "paid",
        "confirmed",
        "cancelled",
        "pending",
        "failed",
        "waiting_approval",
        "checked_in",
        "completed",
        "no_show",
      ].includes(query.status),
      "Trạng thái không hợp lệ",
    );
    if (["pending", "failed"].includes(query.status)) return null;
    const mappedStatus =
      query.status === "paid" || query.status === "confirmed"
        ? "CONFIRMED"
        : query.status.toUpperCase();
    params.set("status", mappedStatus);
  }
  return params.toString();
}
export function explicitFixed(body: any) {
  const parsed = z
    .object({
      centerId: uuid,
      userId: z.string().min(1).max(128).optional(),
      userName: z.string().min(1).max(150),
      guestPhone: z.string().min(8).max(20).optional(),
      markPaid: z.boolean().optional(),
      bookings: z
        .array(
          z.object({ date: z.string(), courtId: uuid, timeslots: z.unknown() }),
        )
        .min(1)
        .max(480),
    })
    .parse(body);
  const byDate = new Map<string, Map<string, number[]>>();
  for (const booking of parsed.bookings) {
    const date = calendarDate(booking.date),
      courts = byDate.get(date) || new Map<string, number[]>();
    assert(!courts.has(booking.courtId), "Sân bị trùng trong cùng ngày");
    courts.set(booking.courtId, hours(booking.timeslots));
    byDate.set(date, courts);
  }
  const occurrences = [...byDate]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, courts]) => ({
      date,
      selections: [...courts]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([courtId, slots]) => ({ courtId, slots })),
    }));
  assert(occurrences.length <= 60, "Tối đa 60 ngày");
  return {
    centerId: parsed.centerId,
    ...(parsed.userId ? { userId: parsed.userId } : {}),
    userName: parsed.userName,
    ...(parsed.guestPhone ? { guestPhone: parsed.guestPhone } : {}),
    ...(parsed.markPaid !== undefined ? { markPaid: parsed.markPaid } : {}),
    startDate: occurrences[0].date,
    endDate: occurrences.at(-1)!.date,
    weekdays: [
      ...new Set(
        occurrences.map((item) =>
          new Date(item.date + "T12:00:00Z").getUTCDay(),
        ),
      ),
    ].sort(),
    selections: occurrences[0].selections,
    occurrences,
  };
}
export function graphqlError(error: unknown) {
  return error instanceof GatewayError
    ? error
    : new GatewayError(400, "Dữ liệu không hợp lệ");
}
