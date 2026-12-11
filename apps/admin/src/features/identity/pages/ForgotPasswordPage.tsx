import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import { KeyRound, MailCheck } from "lucide-react";
import http from "../../../shared/api/http.js";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sentMessage, setSentMessage] = useState<string | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = await http.post<{ message?: string }>(
        "/api/auth/forgot-password",
        { email: email.trim() },
      );
      setSentMessage(
        data?.message ||
          "Nếu email hợp lệ tồn tại trong hệ thống, hướng dẫn đặt lại mật khẩu đã được gửi.",
      );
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
    <main className="min-h-screen flex items-center justify-center bg-gray-50 p-4">
      <section className="w-full max-w-md bg-white border border-gray-200 rounded-2xl p-6 sm:p-8 shadow-sm">
        <div className="flex items-center gap-2 text-emerald-700 font-bold text-xl mb-2">
          <KeyRound size={22} aria-hidden="true" />
          <h1>Khôi phục mật khẩu Quản trị</h1>
        </div>
        <p className="text-sm text-gray-600 mb-5">
          Nhập email tài khoản quản lý hoặc nhân viên để nhận liên kết đặt lại
          mật khẩu.
        </p>

        {sentMessage ? (
          <div
            role="status"
            className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-900 space-y-2"
          >
            <div className="flex items-center gap-2 font-semibold text-emerald-800">
              <MailCheck size={18} aria-hidden="true" />
              <span>Đã tiếp nhận yêu cầu</span>
            </div>
            <p>{sentMessage}</p>
            <Link
              to="/reset-password"
              className="inline-block text-xs font-semibold text-emerald-700 hover:underline"
            >
              Nhập token đặt lại mật khẩu →
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="admin-forgot-email"
                className="block font-medium text-sm mb-1"
              >
                Email
              </label>
              <input
                id="admin-forgot-email"
                type="email"
                required
                disabled={busy}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full border border-gray-300 rounded-lg px-3 py-2.5 text-sm"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg py-2.5 text-sm font-semibold cursor-pointer"
            >
              {busy ? "Đang gửi…" : "Gửi liên kết đặt lại mật khẩu"}
            </button>
          </form>
        )}

        <div className="mt-5 text-center text-sm">
          <Link to="/login" className="text-emerald-700 font-medium hover:underline">
            ← Quay lại Đăng nhập
          </Link>
        </div>
      </section>
    </main>
  );
}
