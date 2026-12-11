import http from "../../../shared/api/http.js";
import { newIdempotencyKey } from "../../../shared/api/errors.js";

export interface ManualPaymentInfo {
  bookingId: string;
  centerId: string;
  centerName: string;
  amount: number;
  paymentStatus: "UNPAID" | "PAID";
  bookingStatus: string;
  mode: "VIETQR_MANUAL" | "PAYOS_AUTO";
  configured: boolean;
  bankBin: string | null;
  bankAccountNo: string | null;
  bankAccountName: string | null;
  transferContent: string;
  vietQrUrl: string | null;
  expiresAt: string;
  billImageFileId: string | null;
}

export async function fetchManualPaymentInfo(
  bookingId: string,
): Promise<ManualPaymentInfo> {
  const { data } = await http.get<ManualPaymentInfo>(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}/manual-payment-info`,
  );
  return data;
}

export async function uploadPaymentBillImage(
  file: File,
  centerId?: string,
): Promise<string> {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("type", "INVOICE");
  if (centerId) formData.append("centerId", centerId);

  const { data } = await http.post<{ fileId?: string; id?: string }>(
    "/api/storage/files",
    formData,
    {
      headers: {
        "Idempotency-Key": newIdempotencyKey(),
      },
    },
  );
  const fileId = data?.fileId || data?.id;
  if (!fileId) {
    throw new Error("Không nhận được mã tệp ảnh bill từ hệ thống lưu trữ");
  }
  return fileId;
}

export async function submitManualPaymentProof(
  bookingId: string,
  billImageFileId: string,
): Promise<{ id: string; status: string; billImageFileId?: string }> {
  const { data } = await http.post<{
    id: string;
    status: string;
    billImageFileId?: string;
  }>(
    `/api/booking/bookings/${encodeURIComponent(bookingId)}/manual-payment-proof`,
    { billImageFileId },
  );
  return data;
}
