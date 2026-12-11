import React, { useEffect, useRef, useState } from "react";
import { apiErrorMessage, newIdempotencyKey } from "../../../shared/api/errors.js";
import { createPassPost, getPassEligibility, updatePassPost } from "../api/passPosts.js";
import { ELIGIBILITY_REASONS, formatDate, formatVnd, slotRanges } from "./passFormat.js";
import AppIcon from "../../../shared/ui/AppIcon.tsx";

const MAX_DESCRIPTION = 2000;

/**
 * "Đăng tin Pass Sân" from a confirmed booking in /my-bookings, or, with
 * `post`, "Sửa tin Pass Sân" for the seller's ACTIVE post (price/description).
 */
export default function CreatePassModal({ booking, post, onClose, onCreated, onUpdated }) {
  const editing = Boolean(post);
  const [eligibility, setEligibility] = useState(null);
  const [checking, setChecking] = useState(!editing);
  const [checkError, setCheckError] = useState("");
  const [price, setPrice] = useState(String(editing ? post.resalePrice : (booking.price ?? 0)));
  const [description, setDescription] = useState(editing ? (post.description ?? "") : "");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  // One key per opened modal: a retry after a lost response cannot create a second post.
  const idempotencyKey = useRef(newIdempotencyKey());

  const bookingId = editing ? null : booking.bookingId;
  useEffect(() => {
    if (!bookingId) return undefined;
    let active = true;
    setChecking(true);
    getPassEligibility(bookingId)
      .then((data) => {
        if (active) setEligibility(data);
      })
      .catch((error) => {
        if (active) setCheckError(apiErrorMessage(error, "Không kiểm tra được điều kiện pass."));
      })
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, [bookingId]);

  const priceNumber = Number(price);
  const priceValid = price.trim() !== "" && Number.isSafeInteger(priceNumber) && priceNumber >= 0;
  const eligible = editing || eligibility?.eligible === true;
  const changed =
    !editing || priceNumber !== post.resalePrice || description.trim() !== (post.description ?? "");

  const submit = async (event) => {
    event.preventDefault();
    if (!eligible || !priceValid || !changed || submitting) return;
    setSubmitting(true);
    setSubmitError("");
    if (editing) {
      try {
        const changes = {};
        if (priceNumber !== post.resalePrice) changes.resalePrice = priceNumber;
        if (description.trim() !== (post.description ?? "")) changes.description = description.trim();
        onUpdated(await updatePassPost(post.id, changes));
      } catch (error) {
        setSubmitError(apiErrorMessage(error, "Sửa tin thất bại, vui lòng thử lại."));
        setSubmitting(false);
      }
      return;
    }
    try {
      const created = await createPassPost(
        {
          bookingId: booking.bookingId,
          resalePrice: priceNumber,
          description: description.trim() || undefined,
        },
        idempotencyKey.current,
      );
      onCreated(created);
    } catch (error) {
      setSubmitError(apiErrorMessage(error, "Đăng tin thất bại, vui lòng thử lại."));
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/60 z-[9999] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="create-pass-title">
      <form onSubmit={submit} className="bg-white rounded-xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]">
        <div className="bg-gradient-to-r from-yellow-500 to-orange-500 p-4 flex justify-between items-center text-white shrink-0">
          <h3 id="create-pass-title" className="font-bold text-lg">
            <AppIcon className={`${editing ? "edit" : "bullhorn"} mr-2`} aria-hidden="true" />{" "}
            {editing ? "Sửa tin Pass Sân" : "Đăng tin Pass Sân"}
          </h3>
          <button type="button" onClick={onClose} aria-label="Đóng" className="hover:bg-white/20 rounded-full w-8 h-8">
            <AppIcon className="times" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 md:p-6 overflow-y-auto space-y-5">
          {editing ? (
            <div className="bg-gray-50 border border-gray-200 p-4 rounded-lg text-sm text-gray-700 space-y-1">
              <h4 className="font-bold text-gray-800 mb-1">{post.bookingSnapshot?.centerName}</h4>
              {(post.bookingSnapshot?.selections || []).map((selection) => (
                <p key={selection.courtId}>
                  {selection.courtName}: {slotRanges(selection.slots)}
                </p>
              ))}
              <p>Ngày: {formatDate(post.bookingSnapshot?.date)}</p>
              <p>
                Giá gốc: <strong>{formatVnd(post.bookingSnapshot?.originalPrice)}</strong>
              </p>
            </div>
          ) : (
            <div className="bg-gray-50 border border-gray-200 p-4 rounded-lg text-sm text-gray-700 space-y-1">
              <h4 className="font-bold text-gray-800 mb-1">{booking.center || booking.centerName}</h4>
              {booking.court_time && <p className="whitespace-pre-line">{booking.court_time}</p>}
              <p>Ngày: {formatDate(booking.date)}</p>
              <p>
                Giá gốc: <strong>{formatVnd(booking.price)}</strong>
              </p>
            </div>
          )}

          {!editing && (
            <p className="text-xs text-gray-500">
              Hệ thống không hoàn tiền cho booking đã xác nhận. Bạn có thể nhượng lại suất chơi trên
              Chợ Pass; tin tự hết hạn 60 phút trước giờ chơi. Tiền giữa bạn và người nhận do hai bên
              tự thỏa thuận.
            </p>
          )}

          {checking && <p role="status" className="text-sm text-gray-500">Đang kiểm tra điều kiện pass...</p>}
          {checkError && (
            <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-lg p-3">
              {checkError}
            </p>
          )}
          {eligibility && !eligible && (
            <div role="alert" className="text-sm text-red-700 bg-red-50 border border-red-100 rounded-lg p-3">
              <p className="font-semibold mb-1">Booking này chưa thể đăng pass:</p>
              <ul className="list-disc pl-5 space-y-0.5">
                {(eligibility.reasons || []).map((reason) => (
                  <li key={reason}>{ELIGIBILITY_REASONS[reason] || reason}</li>
                ))}
              </ul>
            </div>
          )}

          <label className="block">
            <span className="block text-sm font-bold text-gray-700 mb-1">
              Giá muốn pass (VNĐ) <span className="text-red-500">*</span>
            </span>
            <input
              type="number"
              min="0"
              step="1000"
              inputMode="numeric"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
              className="w-full border border-gray-300 rounded-lg p-3 font-bold text-gray-800 text-lg"
              aria-invalid={!priceValid}
            />
            {!priceValid && <span className="text-xs text-red-600">Giá pass phải là số nguyên không âm.</span>}
          </label>

          <label className="block">
            <span className="block text-sm font-bold text-gray-700 mb-1">Ghi chú / Lời nhắn</span>
            <textarea
              rows={3}
              maxLength={MAX_DESCRIPTION}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="VD: Sân có mái che, liên hệ qua tin nhắn để nhận sân..."
              className="w-full border border-gray-300 rounded-lg p-3 resize-none"
            />
            <span className="block text-right text-xs text-gray-400">
              {description.length}/{MAX_DESCRIPTION}
            </span>
          </label>

          {submitError && (
            <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-lg p-3">
              {submitError}
            </p>
          )}
        </div>

        <div className="p-4 bg-gray-50 border-t border-gray-200 shrink-0 flex justify-end gap-3">
          <button type="button" onClick={onClose} className="px-4 sm:px-5 py-2.5 whitespace-nowrap bg-white border border-gray-300 text-gray-700 rounded-lg hover:bg-gray-100">
            Hủy bỏ
          </button>
          <button
            type="submit"
            disabled={!eligible || !priceValid || !changed || submitting}
            className="px-4 sm:px-6 py-2.5 whitespace-nowrap bg-yellow-500 text-white rounded-lg hover:bg-yellow-600 font-bold disabled:opacity-50"
          >
            {editing ? (submitting ? "Đang lưu..." : "Lưu thay đổi") : submitting ? "Đang đăng..." : "Xác nhận đăng"}
          </button>
        </div>
      </form>
    </div>
  );
}
