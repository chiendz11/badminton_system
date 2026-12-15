import { useState, type FormEvent } from "react";
import toast from "react-hot-toast";
import { AlertTriangle, Star, X } from "lucide-react";
import {
  submitBookingReview,
  submitDispute,
  type DisputeCategory,
} from "../api/trust";

export function BookingReviewModal({
  bookingId,
  centerId,
  centerName,
  onClose,
  onSubmitted,
}: {
  bookingId: string;
  centerId: string;
  centerName: string;
  onClose: () => void;
  onSubmitted?: () => void;
}) {
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await submitBookingReview(centerId, bookingId, {
        rating,
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      });
      toast.success("Cảm ơn bạn đã gửi đánh giá!");
      onSubmitted?.();
      onClose();
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message || "Không thể gửi đánh giá lúc này.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <Star size={18} className="text-amber-500 fill-amber-400" />
            <span>Đánh giá sân: {centerName}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <span className="block text-xs font-semibold text-slate-700 mb-1.5">
              Mức độ hài lòng (1–5 sao)
            </span>
            <div className="flex items-center gap-2">
              {[1, 2, 3, 4, 5].map((score) => (
                <button
                  key={score}
                  type="button"
                  onClick={() => setRating(score)}
                  className={`px-3 py-1.5 rounded-xl border text-sm font-semibold cursor-pointer ${
                    rating === score
                      ? "bg-amber-50 border-amber-400 text-amber-800"
                      : "bg-white border-slate-200 text-slate-600"
                  }`}
                >
                  {score} ★
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="review-comment"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Nhận xét trải nghiệm sân
            </label>
            <textarea
              id="review-comment"
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Chất lượng thảm, ánh sáng, thái độ nhân viên..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-sm cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {busy ? "Đang gửi…" : "Gửi đánh giá"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function DisputeReportModal({
  bookingId,
  centerId,
  centerName,
  onClose,
  onSubmitted,
}: {
  bookingId?: string;
  centerId?: string;
  centerName?: string;
  onClose: () => void;
  onSubmitted?: () => void;
}) {
  const [category, setCategory] = useState<DisputeCategory>("QR_NOT_APPROVED");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (description.trim().length < 10) {
      toast.error("Vui lòng mô tả sự cố chi tiết ít nhất 10 ký tự.");
      return;
    }
    setBusy(true);
    try {
      await submitDispute({
        category,
        description: description.trim(),
        ...(bookingId ? { bookingId } : {}),
        ...(centerId ? { centerId } : {}),
      });
      toast.success("Đã gửi báo cáo sự cố tới Ban Quản trị.");
      onSubmitted?.();
      onClose();
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message || "Không thể gửi khiếu nại.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl border border-slate-200"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <AlertTriangle size={18} className="text-rose-600" />
            <span>Báo cáo sự cố {centerName ? `— ${centerName}` : ""}</span>
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="text-slate-400 hover:text-slate-700 cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="dispute-cat"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Loại sự cố
            </label>
            <select
              id="dispute-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value as DisputeCategory)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="QR_NOT_APPROVED">
                Đã chuyển khoản VietQR nhưng sân không duyệt
              </option>
              <option value="DOUBLE_BOOKING">
                Trùng lịch / bị từ chối nhận sân dù đã đặt
              </option>
              <option value="PASS_SCAM">
                Tranh chấp hoặc gian lận nhượng sân (Pass sân)
              </option>
              <option value="COURT_QUALITY">
                Cơ sở vật chất / sân bãi không đúng mô tả
              </option>
              <option value="OTHER">Sự cố khác</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="dispute-desc"
              className="block text-xs font-semibold text-slate-700 mb-1"
            >
              Nội dung chi tiết *
            </label>
            <textarea
              id="dispute-desc"
              rows={4}
              required
              minLength={10}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Mô tả thời gian, mã giao dịch chuyển khoản hoặc sự việc xảy ra..."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl border border-slate-200 text-sm cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              {busy ? "Đang gửi…" : "Gửi khiếu nại"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
