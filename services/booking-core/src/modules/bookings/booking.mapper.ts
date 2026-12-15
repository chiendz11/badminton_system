import { bookingEndsAt, bookingStartsAt } from "../../common/domain/payment";
import { FullBooking } from "../../infrastructure/database/booking-records";

export function bookingView(booking: FullBooking) {
  const res = booking.reservation;
  const validDate =
    typeof res.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(res.date);
  const startsAt = validDate
    ? bookingStartsAt(res.date, res.selections)
    : null;
  const step = res.center.slotGranularity === 30 ? 30 : 60;
  const endsAt = validDate
    ? bookingEndsAt(res.date, res.selections, step)
    : null;
  return {
    id: booking.id,
    reservationId: res.id,
    centerId: res.centerId,
    centerName: res.center.name,
    slotGranularity: step,
    userId: booking.ownerUserId,
    userName: booking.ownerUserName,
    date: res.date,
    ...(startsAt ? { startsAt: startsAt.toISOString() } : {}),
    ...(endsAt ? { endsAt: endsAt.toISOString() } : {}),
    status: booking.status,
    type: booking.type,
    channel: booking.channel,
    paymentStatus: booking.paymentStatus,
    ...(booking.guestPhone ? { guestPhone: booking.guestPhone } : {}),
    ...(booking.checkInNote ? { checkInNote: booking.checkInNote } : {}),
    ...(booking.checkedInAt
      ? { checkedInAt: booking.checkedInAt.toISOString() }
      : {}),
    ...(booking.noShowAt ? { noShowAt: booking.noShowAt.toISOString() } : {}),
    ...(booking.billImageFileId
      ? { billImageFileId: booking.billImageFileId }
      : {}),
    totalPrice: res.totalPrice,
    basePrice: res.basePrice,
    discountAmount: res.discountAmount,
    discountPercent: res.discountPercent,
    createdAt: booking.createdAt,
    selections: res.selections,
  };
}
