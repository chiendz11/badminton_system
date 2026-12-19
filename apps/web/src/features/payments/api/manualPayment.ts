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

interface PresignResponse {
  fileId: string;
  uploadUrl?: string;
  method?: string;
  headers?: Record<string, string>;
  alreadyReady?: boolean;
  file?: { id?: string };
}

export async function uploadPaymentBillImage(
  file: File,
  centerId?: string,
): Promise<string> {
  const mimeType = file.type || "image/png";
  const idempotencyKey = newIdempotencyKey();

  try {
    const { data: presign } = await http.post<PresignResponse>(
      "/api/storage/files/presign",
      {
        type: "PAYMENT_PROOF",
        mimeType,
        sizeBytes: file.size,
        ...(centerId ? { centerId } : {}),
      },
      { headers: { "Idempotency-Key": idempotencyKey } },
    );

    if (presign?.alreadyReady && presign.fileId) {
      return presign.fileId;
    }
    if (!presign?.fileId || !presign?.uploadUrl) {
      throw new Error("Không nhận được đường dẫn tải ảnh trực tiếp lên S3");
    }

    const putRes = await fetch(presign.uploadUrl, {
      method: presign.method || "PUT",
      headers: presign.headers || { "Content-Type": mimeType },
      body: file,
    });
    if (!putRes.ok) {
      throw new Error(`Tải ảnh bill trực tiếp lên S3 thất bại (HTTP ${putRes.status})`);
    }

    const { data: completed } = await http.post<{ id?: string; fileId?: string }>(
      `/api/storage/files/${encodeURIComponent(presign.fileId)}/complete`,
    );
    return completed?.id || completed?.fileId || presign.fileId;
  } catch (err) {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (status !== 501) throw err;
  }

  // Fallback for storage providers without direct presigned PUT (e.g. in-memory test backend).
  const formData = new FormData();
  formData.append("file", file);
  formData.append("type", "PAYMENT_PROOF");
  if (centerId) formData.append("centerId", centerId);

  const { data } = await http.post<{ fileId?: string; id?: string }>(
    "/api/storage/files",
    formData,
    {
      headers: {
        "Idempotency-Key": idempotencyKey,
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
