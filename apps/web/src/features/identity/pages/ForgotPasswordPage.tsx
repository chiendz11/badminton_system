import { useContext, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { KeyRound, MailCheck } from "lucide-react";
import http from "../../../shared/api/http.js";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";

export default function ForgotPasswordPage() {
  const { oidcEnabled, loginWithOidc } = (useContext(SessionContext) as {
    oidcEnabled?: boolean;
    loginWithOidc?: (opts?: { returnTo?: string }) => Promise<void>;
  } | null) || {};
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  if (oidcEnabled) {
    return (
      <main className="min-h-screen bg-slate-50 pt-24 pb-16 px-4">
        <section className="mx-auto max-w-md rounded-3xl bg-white border border-slate-200 shadow-sm p-6 sm:p-8">
          <div className="flex items-center gap-2.5 text-emerald-700 font-bold text-xl mb-2">
            <KeyRound size={22} aria-hidden="true" />
            <h1>Quên mật khẩu</h1>
          </div>
          <p className="text-sm text-slate-600 mb-6">
            Chức năng đặt lại mật khẩu được quản lý an toàn qua trang tài khoản Đặt Sân 247 (Keycloak).
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void loginWithOidc?.({ returnTo: "/centers" });
            }}
            className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            Tới trang đăng nhập & Quên mật khẩu
          </button>
          <div className="mt-5 text-center text-sm text-slate-600">
            <Link to="/centers" className="text-emerald-700 font-medium hover:underline">
              ← Quay lại trang đặt sân
            </Link>
          </div>
        </section>
      </main>
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = await http.post<{ message?: string }>(
        "/api/auth/forgot-password",
        { email: email.trim() },
      );
      const msg =
        data?.message ||
        "Nếu email hợp lệ tồn tại trong hệ thống, hướng dẫn đặt lại mật khẩu đã được gửi.";
      setSentMessage(msg);
      toast.success("Đã gửi yêu cầu đặt lại mật khẩu.");
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message || "Không thể gửi yêu cầu lúc này.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 pt-24 pb-16 px-4">
      <section className="mx-auto max-w-md rounded-3xl bg-white border border-slate-200 shadow-sm p-6 sm:p-8">
        <div className="flex items-center gap-2.5 text-emerald-700 font-bold text-xl mb-2">
          <KeyRound size={22} aria-hidden="true" />
          <h1>Quên mật khẩu</h1>
        </div>
        <p className="text-sm text-slate-600 mb-6">
          Nhập email tài khoản của bạn. Hệ thống sẽ gửi đường dẫn đặt lại mật
          khẩu dùng 1 lần (hiệu lực 30 phút).
        </p>

        {sentMessage ? (
          <div
            role="status"
            className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-900 space-y-3"
          >
            <div className="flex items-center gap-2 font-semibold text-emerald-800">
              <MailCheck size={18} aria-hidden="true" />
              <span>Kiểm tra hộp thư của bạn</span>
            </div>
            <p>{sentMessage}</p>
            <div className="pt-1 flex gap-3">
              <Link
                to="/reset-password"
                className="text-xs font-semibold text-emerald-700 hover:underline"
              >
                Đã có mã xác nhận? Đặt lại ngay →
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="forgot-email"
                className="block text-sm font-medium text-slate-700 mb-1"
              >
                Địa chỉ email
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                disabled={busy}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="email@example.com"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white py-2.5 text-sm font-semibold cursor-pointer"
            >
              {busy ? "Đang gửi…" : "Gửi liên kết đặt lại mật khẩu"}
            </button>
          </form>
        )}

        <div className="mt-5 text-center text-sm text-slate-600">
          <Link to="/centers" className="text-emerald-700 font-medium hover:underline">
            ← Quay lại trang đặt sân
          </Link>
        </div>
      </section>
    </main>
  );
}
