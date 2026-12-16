import { useContext, useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import "../styles/login-modal.css";
import AppIcon from "./AppIcon.tsx";
import { SessionContext } from "../session/SessionContext.jsx";

function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.3 0 6.08-1.09 8.105-2.96l-3.88-3.05c-1.09.73-2.49 1.16-4.225 1.16-3.25 0-6.01-2.19-6.995-5.15H1.01v3.14C3.02 21.13 7.21 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.005 14c-.25-.73-.39-1.52-.39-2.33 0-.81.14-1.6.39-2.33V6.2H1.01C.37 7.47 0 8.9 0 11.67s.37 4.2 1.01 5.47L5.005 14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.62c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.09 15.3 0 12 0 7.21 0 3.02 2.87 1.01 7.05l3.995 3.14C5.99 7.23 8.75 4.62 12 4.62Z"
      />
    </svg>
  );
}

// onSubmit sẽ được nối với API Identity ở bước tích hợp.
export default function LoginModal({ isOpen, onClose, onSubmit }) {
  const { oidcEnabled, loginWithOidc } = useContext(SessionContext) || {};
  const dialogRef = useRef(null);
  const emailRef = useRef(null);
  const titleId = useId();
  const emailId = useId();
  const passwordId = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submittingRef = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen) {
      if (dialog.open) dialog.close();
      setPassword("");
      setShowPassword(false);
      setError("");
      return;
    }
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    if (!dialog.open) dialog.showModal();
    document.body.style.overflow = "hidden";
    emailRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [isOpen]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (!onSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    setError("");
    try {
      await onSubmit({ email: email.trim().toLowerCase(), password });
      onClose();
    } catch (failure) {
      if (failure?.response?.status === 403 && failure?.response?.data?.message) {
        setError(failure.response.data.message);
      } else {
        setError("Không thể đăng nhập. Vui lòng kiểm tra thông tin hoặc thử lại sau.");
      }
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
  }

  async function handleOidc(options) {
    setBusy(true);
    setError("");
    try {
      const returnTo = `${window.location.pathname}${window.location.search}`;
      await loginWithOidc?.({ ...options, returnTo });
    } catch {
      setError("Không thể chuyển tới trang đăng nhập. Vui lòng thử lại.");
      setBusy(false);
    }
  }

  function requestClose() {
    if (!submittingRef.current) onClose();
  }

  return (
    <dialog
      ref={dialogRef}
      className="identity-login"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right ||
            event.clientY < box.top || event.clientY > box.bottom) requestClose();
      }}
    >
      <div className="identity-login__layout">
        <aside className="identity-login__welcome">
          <span className="identity-login__brand">ĐẶT<span>SÂN</span>247</span>
          <AppIcon className="table-tennis identity-login__symbol" aria-hidden="true" />
          <h2>Xin chào bạn!</h2>
          <p>Đăng nhập để đặt sân và quản lý lịch chơi của bạn.</p>
        </aside>
        <section className="identity-login__content">
          <button type="button" className="identity-login__close" aria-label="Đóng đăng nhập"
            onClick={requestClose} disabled={busy}>×</button>
          <h2 id={titleId}>Đăng nhập</h2>
          <p className="identity-login__intro">Chào mừng bạn trở lại Đặt Sân 247.</p>
          {oidcEnabled ? (
            <div className="space-y-3 mt-4">
              {error && <p className="identity-login__error" role="alert">{error}</p>}
              <button
                type="button"
                className="identity-login__submit"
                disabled={busy}
                onClick={() => handleOidc()}
              >
                {busy ? "Đang chuyển hướng…" : "Đăng nhập bằng tài khoản Đặt Sân 247"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => handleOidc({ kcIdpHint: "google" })}
                className="flex min-h-11 w-full items-center justify-center gap-2.5 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
              >
                <GoogleLogo />
                <span>Tiếp tục với Google</span>
              </button>
              <p className="mb-0 pt-2 text-center text-sm text-slate-600">
                Chưa có tài khoản?{" "}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleOidc({ prompt: "create" })}
                  className="font-semibold text-emerald-800 hover:underline bg-transparent border-0 p-0 cursor-pointer"
                >
                  Đăng ký
                </button>
              </p>
            </div>
          ) : (
            <>
              <form onSubmit={handleSubmit} aria-busy={busy}>
                <div className="identity-login__field">
                  <label htmlFor={emailId}>Email</label>
                  <input ref={emailRef} id={emailId} name="email" type="email" autoComplete="username"
                    placeholder="Email của bạn" value={email} onChange={(event) => setEmail(event.target.value)}
                    required maxLength={254} disabled={busy} />
                </div>
                <div className="identity-login__field">
                  <label htmlFor={passwordId}>Mật khẩu</label>
                  <div className="identity-login__password">
                    <input id={passwordId} name="password" type={showPassword ? "text" : "password"}
                      autoComplete="current-password" placeholder="Nhập mật khẩu" value={password}
                      onChange={(event) => setPassword(event.target.value)} required disabled={busy} />
                    <button type="button" className="identity-login__toggle" disabled={busy}
                      aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"} aria-pressed={showPassword}
                      onClick={() => setShowPassword((value) => !value)}>
                      <AppIcon className={showPassword ? "eye-slash" : "eye"} aria-hidden="true" />
                    </button>
                  </div>
                </div>
                {error && <p className="identity-login__error" role="alert">{error}</p>}
                <button type="submit" className="identity-login__submit" disabled={busy || !onSubmit}>
                  {busy ? "Đang đăng nhập…" : "Đăng nhập"}
                </button>
              </form>
              {!busy && (
                <div className="mb-0 mt-4 text-center text-sm text-slate-600 space-y-1.5">
                  <p className="m-0">
                    <Link
                      to="/forgot-password"
                      onClick={requestClose}
                      className="font-medium text-emerald-700 hover:underline"
                    >
                      Quên mật khẩu?
                    </Link>
                  </p>
                  <p className="m-0">
                    Chưa có tài khoản?{" "}
                    <Link to="/register" className="font-semibold text-emerald-800">
                      Đăng ký
                    </Link>
                  </p>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </dialog>
  );
}
