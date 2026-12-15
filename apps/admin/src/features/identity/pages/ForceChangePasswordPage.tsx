import { useContext, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { Eye, EyeOff, KeyRound, ShieldAlert } from "lucide-react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { ROLES } from "../../../shared/constants/roles.js";
import { changePassword } from "../api/auth.js";

export default function ForceChangePasswordPage() {
  const session = useContext(SessionContext) as {
    admin?: { role?: string; name?: string; email?: string; mustChangePassword?: boolean } | null;
    updateSession: (next: unknown) => void;
    logout: () => Promise<void>;
  } | null;
  const navigate = useNavigate();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (newPassword.length < 8 || /\s/.test(newPassword)) {
      setError("Mật khẩu mới phải từ 8–72 ký tự và không chứa khoảng trắng.");
      return;
    }
    if (newPassword === currentPassword) {
      setError("Mật khẩu mới phải khác mật khẩu ban đầu.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Xác nhận mật khẩu mới chưa khớp.");
      return;
    }

    setBusy(true);
    try {
      const nextSession = await changePassword({ currentPassword, newPassword });
      session?.updateSession(nextSession);
      toast.success("Đổi mật khẩu thành công! Đang chuyển vào hệ thống.");
      const role = nextSession?.profile?.role ?? session?.admin?.role;
      navigate(role === ROLES.STAFF ? "/center-status" : "/dashboard", {
        replace: true,
      });
    } catch (failure: unknown) {
      const err = failure as { response?: { data?: { message?: string } } };
      setError(
        err?.response?.data?.message ||
          "Không thể đổi mật khẩu. Vui lòng kiểm tra lại mật khẩu hiện tại.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
      <section className="w-full max-w-md bg-white rounded-2xl shadow-lg border border-slate-200 p-8">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200 mb-4">
          <ShieldAlert size={14} aria-hidden="true" />
          <span>Yêu cầu bảo mật lần đăng nhập đầu tiên</span>
        </div>

        <h1 className="text-2xl font-bold text-slate-900 mb-2 flex items-center gap-2">
          <KeyRound size={22} className="text-emerald-600" aria-hidden="true" />
          <span>Đổi mật khẩu cá nhân</span>
        </h1>
        <p className="text-sm text-slate-600 mb-6">
          Tài khoản <strong>{session?.admin?.name || session?.admin?.email}</strong> đang
          sử dụng mật khẩu khởi tạo. Vui lòng đặt mật khẩu riêng để tiếp tục làm việc.
        </p>

        <form onSubmit={handleSubmit} aria-busy={busy} className="space-y-4">
          <div>
            <label
              htmlFor="current-password"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Mật khẩu hiện tại (do quản lý cấp)
            </label>
            <div className="relative">
              <input
                id="current-password"
                type={showCurrent ? "text" : "password"}
                required
                disabled={busy}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              />
              <button
                type="button"
                aria-label={showCurrent ? "Ẩn mật khẩu hiện tại" : "Hiện mật khẩu hiện tại"}
                onClick={() => setShowCurrent((v) => !v)}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700"
              >
                {showCurrent ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="new-password"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Mật khẩu mới (8–72 ký tự)
            </label>
            <div className="relative">
              <input
                id="new-password"
                type={showNext ? "text" : "password"}
                required
                minLength={8}
                maxLength={72}
                disabled={busy}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 pr-10 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
              />
              <button
                type="button"
                aria-label={showNext ? "Ẩn mật khẩu mới" : "Hiện mật khẩu mới"}
                onClick={() => setShowNext((v) => !v)}
                className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700"
              >
                {showNext ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </div>

          <div>
            <label
              htmlFor="confirm-password"
              className="block text-sm font-medium text-slate-700 mb-1"
            >
              Xác nhận mật khẩu mới
            </label>
            <input
              id="confirm-password"
              type={showNext ? "text" : "password"}
              required
              minLength={8}
              maxLength={72}
              disabled={busy}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            />
          </div>

          {error && (
            <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full bg-emerald-600 text-white rounded-xl py-2.5 font-semibold text-sm hover:bg-emerald-700 disabled:opacity-60 transition-colors cursor-pointer"
          >
            {busy ? "Đang cập nhật…" : "Lưu mật khẩu mới & Tiếp tục"}
          </button>
        </form>

        <div className="mt-4 pt-4 border-t border-slate-100 text-center">
          <button
            type="button"
            onClick={() => void session?.logout()}
            className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            Đăng xuất tài khoản này
          </button>
        </div>
      </section>
    </main>
  );
}
