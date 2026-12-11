import { FullBooking } from "../../infrastructure/database/booking-records";
export function bookingView(booking: FullBooking) {
  const res = booking.reservation;
  return {
    id: booking.id,
    reservationId: res.id,
    centerId: res.centerId,
    centerName: res.center.name,
    userId: booking.ownerUserId,
    userName: booking.ownerUserName,
    date: res.date,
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
