import { useMemo, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import toast from "react-hot-toast";
import { CheckCircle2, LockKeyhole } from "lucide-react";
import http from "../../../shared/api/http.js";

function extractInitialToken(hash: string, search: string): string {
  const fromHash = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  if (fromHash) return fromHash;
  return new URLSearchParams(search).get("token") || "";
}

export default function ResetPasswordPage() {
  const location = useLocation();
  const initialToken = useMemo(
    () => extractInitialToken(location.hash, location.search),
    [location.hash, location.search],
  );

  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error("Mật khẩu xác nhận không khớp.");
      return;
    }
    setBusy(true);
    try {
      await http.post("/api/auth/reset-password", {
        token: token.trim(),
        newPassword,
      });
      setDone(true);
      toast.success("Đặt lại mật khẩu thành công.");
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message ||
          "Không thể đặt lại mật khẩu. Vui lòng kiểm tra liên kết.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 pt-24 pb-16 px-4">
      <section className="mx-auto max-w-md rounded-3xl bg-white border border-slate-200 shadow-sm p-6 sm:p-8">
        <div className="flex items-center gap-2.5 text-emerald-700 font-bold text-xl mb-2">
          <LockKeyhole size={22} aria-hidden="true" />
          <h1>Đặt lại mật khẩu</h1>
        </div>
        <p className="text-sm text-slate-600 mb-6">
          Nhập mật khẩu mới (8–72 ký tự, không chứa khoảng trắng). Tất cả phiên
          đăng nhập cũ sẽ được thu hồi.
        </p>

        {done ? (
          <div
            role="status"
            className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 text-sm text-emerald-900 space-y-3"
          >
            <div className="flex items-center gap-2 font-bold text-emerald-800">
              <CheckCircle2 size={18} aria-hidden="true" />
              <span>Đặt lại mật khẩu thành công!</span>
            </div>
            <p>Bạn có thể đăng nhập lại bằng mật khẩu mới.</p>
            <Link
              to="/centers"
              className="inline-flex items-center px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
            >
              Về trang đặt sân
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {!initialToken && (
              <div>
                <label
                  htmlFor="reset-token"
                  className="block text-sm font-medium text-slate-700 mb-1"
                >
                  Mã token đặt lại
                </label>
                <input
                  id="reset-token"
                  type="text"
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="reset-new-pw"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Mật khẩu mới
              </label>
              <input
                id="reset-new-pw"
                type="password"
                required
                minLength={8}
                maxLength={72}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="reset-confirm-pw"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Nhập lại mật khẩu mới
              </label>
              <input
                id="reset-confirm-pw"
                type="password"
                required
                minLength={8}
                maxLength={72}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white py-2.5 text-sm font-semibold cursor-pointer"
            >
              {busy ? "Đang cập nhật…" : "Xác nhận đổi mật khẩu"}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
