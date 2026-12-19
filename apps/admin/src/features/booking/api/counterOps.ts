import axiosInstance from "../../../shared/api/http.js";

export type CenterPaymentMode = "VIETQR_MANUAL" | "PAYOS_AUTO";
export type CourtBlockType = "MAINTENANCE" | "INTERNAL_EVENT";
export type CounterChannel = "WALK_IN" | "PHONE_BOOKING";

export interface CenterPaymentConfig {
  configured: boolean;
  centerId: string;
  mode: CenterPaymentMode;
  bankBin: string | null;
  bankAccountNo: string | null;
  bankAccountName: string | null;
  hasPayosConfig: boolean;
  payosClientId?: string;
  updatedAt: string | null;
}

export interface UpsertCenterPaymentConfigInput {
  mode: CenterPaymentMode;
  bankBin: string;
  bankAccountNo: string;
  bankAccountName: string;
  payosClientId?: string;
  payosApiKey?: string;
  payosChecksumKey?: string;
  currentPassword?: string;
}

export interface CourtBlockItem {
  id: string;
  centerId: string;
  courtId: string;
  courtName: string;
  type: CourtBlockType;
  startsAt: string;
  endsAt: string;
  reason: string;
  createdBy: string;
  createdAt: string;
}

export interface CounterBookingPayload {
  centerId: string;
  channel: CounterChannel;
  date: string;
  selections: Array<{ courtId: string; slots: number[] }>;
  customerName: string;
  customerPhone: string;
  payNow?: boolean;
  trustedCustomerPayLater?: boolean;
}

export interface PhoneBookingHoldResponse {
  reservationId: string;
  status: "HELD";
  channel: "PHONE_BOOKING";
  expiresAt: string;
  totalPrice: number;
  transferContent: string;
  vietQrUrl: string | null;
}

export async function fetchCenterPaymentConfig(
  centerId: string,
): Promise<CenterPaymentConfig> {
  const { data } = await axiosInstance.get<CenterPaymentConfig>(
    `/api/booking/centers/${encodeURIComponent(centerId)}/payment-config`,
  );
  return data;
}

export async function upsertCenterPaymentConfig(
  centerId: string,
  payload: UpsertCenterPaymentConfigInput,
): Promise<CenterPaymentConfig> {
  const { data } = await axiosInstance.put<CenterPaymentConfig>(
    `/api/booking/centers/${encodeURIComponent(centerId)}/payment-config`,
    payload,
  );
  return data;
}

export async function listCourtBlocks(
  centerId: string,
  date?: string,
): Promise<{ items: CourtBlockItem[] }> {
  const { data } = await axiosInstance.get<{ items: CourtBlockItem[] }>(
    `/api/booking/centers/${encodeURIComponent(centerId)}/court-blocks`,
    { params: date ? { date } : undefined },
  );
  return data;
}

export async function createCourtBlock(
  centerId: string,
  payload: {
    courtIds: string[];
    date: string;
    startMinute: number;
    endMinute: number;
    type: CourtBlockType;
    reason: string;
  },
): Promise<{ items: CourtBlockItem[] }> {
  const { data } = await axiosInstance.post<{ items: CourtBlockItem[] }>(
    `/api/booking/centers/${encodeURIComponent(centerId)}/court-blocks`,
    payload,
  );
  return data;
}

export async function cancelCourtBlock(
  centerId: string,
  blockId: string,
): Promise<{ id: string; cancelledAt: string | null }> {
  const { data } = await axiosInstance.delete<{
    id: string;
    cancelledAt: string | null;
  }>(
    `/api/booking/centers/${encodeURIComponent(centerId)}/court-blocks/${encodeURIComponent(blockId)}`,
  );
  return data;
}

export async function createCounterBooking(
  payload: CounterBookingPayload,
  idempotencyKey = crypto.randomUUID(),
): Promise<{ booking?: Record<string, unknown> } | PhoneBookingHoldResponse> {
  const { data } = await axiosInstance.post(
    "/api/booking/bookings/counter",
    payload,
    { headers: { "Idempotency-Key": idempotencyKey } },
  );
  return data;
}

export async function approveBookingPayment(bookingId: string) {
  const { data } = await axiosInstance.post(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}/approve-payment`,
  );
  return data;
}

export async function rejectBookingPayment(bookingId: string, reason: string) {
  const { data } = await axiosInstance.post(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}/reject-payment`,
    { reason },
  );
  return data;
}

export interface BookingLookupView {
  id: string;
  centerId: string;
  centerName: string;
  slotGranularity?: number;
  userId?: string;
  userName: string;
  date: string;
  startsAt?: string;
  endsAt?: string;
  status: string;
  type?: string;
  channel?: string;
  paymentStatus: string;
  guestPhone?: string;
  checkInNote?: string;
  checkedInAt?: string;
  noShowAt?: string;
  billImageFileId?: string;
  totalPrice: number;
  selections: Array<{
    courtId: string;
    courtName?: string;
    slots: number[];
    price?: number;
  }>;
}

export async function getBookingById(
  bookingId: string,
): Promise<BookingLookupView> {
  const { data } = await axiosInstance.get<BookingLookupView>(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}`,
  );
  return data;
}

export async function checkInBooking(bookingId: string, note?: string) {
  const { data } = await axiosInstance.post(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}/check-in`,
    note ? { note } : {},
  );
  return data;
}

export async function completeBooking(bookingId: string) {
  const { data } = await axiosInstance.post(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}/complete`,
  );
  return data;
}

export async function markBookingNoShow(bookingId: string) {
  const { data } = await axiosInstance.post(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}/no-show`,
  );
  return data;
}

export async function rescheduleBooking(
  bookingId: string,
  payload: {
    date: string;
    selections: Array<{ courtId: string; slots: number[] }>;
    reason: string;
  },
) {
  const { data } = await axiosInstance.post(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}/reschedule`,
    payload,
  );
  return data;
}

export async function forceCancelBooking(bookingId: string, reason: string) {
  const { data } = await axiosInstance.post(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}/force-cancel`,
    { reason },
  );
  return data;
}

export interface ReconciliationItem {
  paymentAttemptId: string;
  bookingId: string;
  amount: number;
  currency: string;
  status: string;
  expiresAt: string;
  settledAt: string | null;
  centerId: string;
  centerName: string;
  bookingDate: string;
  customerName: string;
  selections: Array<{
    courtId: string;
    courtName: string;
    slots: number[];
    price: number;
  }>;
}

export async function fetchReconciliations(
  centerId?: string,
): Promise<{ items: ReconciliationItem[] }> {
  const { data } = await axiosInstance.get<{ items: ReconciliationItem[] }>(
    "/api/booking/payments/reconciliations",
    { params: centerId ? { centerId } : undefined },
  );
  return data;
}

export async function reconcilePaymentAttempt(
  paymentAttemptId: string,
  payload: {
    resolution: "RESTORE_BOOKING" | "REFUNDED_DIRECTLY" | "RESCHEDULED";
    reason: string;
    refundProofFileId?: string;
  },
) {
  const { data } = await axiosInstance.post(
    `/api/booking/payments/${encodeURIComponent(paymentAttemptId)}/reconcile`,
    payload,
  );
  return data;
}
