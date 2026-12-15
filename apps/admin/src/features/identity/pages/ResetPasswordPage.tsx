import { useMemo, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import toast from "react-hot-toast";
import { CheckCircle2, LockKeyhole } from "lucide-react";
import http from "../../../shared/api/http.js";

function readToken(hash: string, search: string): string {
  const h = new URLSearchParams(hash.replace(/^#/, "")).get("token");
  if (h) return h;
  return new URLSearchParams(search).get("token") || "";
}

export default function ResetPasswordPage() {
  const location = useLocation();
  const initialToken = useMemo(
    () => readToken(location.hash, location.search),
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
          "Liên kết hoặc token không hợp lệ hoặc đã hết hạn.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <section className="w-full max-w-md bg-white border border-gray-200 rounded-2xl p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-2 text-emerald-700 font-bold text-xl mb-2">
          <LockKeyhole size={22} aria-hidden="true" />
          <h1>Đặt lại mật khẩu Quản trị</h1>
        </div>
        <p className="text-sm text-gray-600 mb-5">
          Thiết lập mật khẩu mới (8–72 ký tự, không chứa khoảng trắng).
        </p>

        {done ? (
          <div
            role="status"
            className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-900 space-y-3"
          >
            <div className="flex items-center gap-2 font-semibold text-emerald-800">
              <CheckCircle2 size={18} aria-hidden="true" />
              <span>Đổi mật khẩu thành công!</span>
            </div>
            <Link
              to="/login"
              className="inline-block px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-700"
            >
              Đăng nhập ngay
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {!initialToken && (
              <div>
                <label
                  htmlFor="admin-reset-token"
                  className="block font-medium text-sm mb-1"
                >
                  Token đặt lại mật khẩu
                </label>
                <input
                  id="admin-reset-token"
                  type="text"
                  required
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm"
                />
              </div>
            )}
            <div>
              <label
                htmlFor="admin-reset-new"
                className="block font-medium text-sm mb-1"
              >
                Mật khẩu mới
              </label>
              <input
                id="admin-reset-new"
                type="password"
                required
                minLength={8}
                maxLength={72}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm"
              />
            </div>
            <div>
              <label
                htmlFor="admin-reset-confirm"
                className="block font-medium text-sm mb-1"
              >
                Xác nhận mật khẩu mới
              </label>
              <input
                id="admin-reset-confirm"
                type="password"
                required
                minLength={8}
                maxLength={72}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg py-2.5 text-sm font-semibold cursor-pointer"
            >
              {busy ? "Đang cập nhật…" : "Xác nhận đặt lại"}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
