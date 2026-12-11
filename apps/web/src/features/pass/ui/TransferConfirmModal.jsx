import React from "react";
import AppIcon from "../../../shared/ui/AppIcon.tsx";

export default function TransferConfirmModal({ candidate, busy, error, onCancel, onConfirm }) {
  return (
    <div className="fixed inset-0 z-[1110] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="transfer-title">
      <div className="absolute inset-0 bg-black/70" onClick={busy ? undefined : onCancel}></div>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm relative z-10 overflow-hidden">
        <div className="p-6 text-center">
          <div className="w-16 h-16 bg-yellow-100 text-yellow-500 rounded-full flex items-center justify-center mx-auto mb-4 text-3xl">
            <AppIcon className="exchange-alt" aria-hidden="true" />
          </div>
          <h3 id="transfer-title" className="font-bold text-xl text-gray-800 mb-2">
            Xác nhận chuyển sân?
          </h3>
          <p className="text-gray-500 text-sm mb-2">
            Bạn có chắc chắn muốn chuyển booking này cho
            <span className="font-bold text-gray-800 block mt-1 text-lg">
              {candidate.displayName || "Người dùng"}
            </span>
          </p>
          <p className="text-xs text-gray-500 mb-5">
            Sau khi chuyển, booking thuộc về người nhận và không thể hoàn tác. Tiền
            giữa hai bên do hai bên tự thỏa thuận.
          </p>
          {error && (
            <p role="alert" className="text-sm text-red-600 bg-red-50 rounded-lg p-2 mb-4">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="flex-1 py-3 rounded-xl border border-gray-200 font-bold text-gray-600 hover:bg-gray-50 disabled:opacity-60"
            >
              Hủy bỏ
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className="flex-1 py-3 rounded-xl bg-green-600 text-white font-bold hover:bg-green-700 disabled:opacity-60"
            >
              {busy ? "Đang chuyển..." : "Đồng ý"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
