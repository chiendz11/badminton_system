import { useState } from "react";
import { Eye, EyeOff, LogIn } from "lucide-react";
import type { KcContext } from "../KcContext";
import Template from "../Template";
import { isAdminClient } from "../i18n";
import { translateKcMessage } from "../messages";

type LoginPageContext = Extract<KcContext, { pageId: "login.ftl" }>;

const inputClass =
  "min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0c8040]";

function GoogleLogo() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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

export default function Login({ kcContext }: { kcContext: LoginPageContext }) {
  const {
    social,
    realm,
    url,
    usernameHidden,
    login,
    auth,
    registrationDisabled,
    messagesPerField,
  } = kcContext;

  const adminPortal = isAdminClient(kcContext);
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  const visibleProviders = adminPortal
    ? []
    : (social?.providers ?? []);

  const fieldError = messagesPerField.existsError("username", "password")
    ? translateKcMessage(messagesPerField.getFirstError("username", "password"))
    : "";

  return (
    <Template
      kcContext={kcContext}
      title={adminPortal ? "Đăng nhập quản trị" : "Đăng nhập"}
      subtitle={
        adminPortal
          ? "Dành cho quản trị viên hệ thống, quản lý cụm sân và nhân viên trực quầy."
          : "Đăng nhập để đặt sân cầu lông, quản lý lịch đặt và kết nối cộng đồng."
      }
      icon={<LogIn className="h-6 w-6" />}
    >
      {realm.password && (
        <form
          id="kc-form-login"
          action={url.loginAction}
          method="post"
          onSubmit={() => {
            setSubmitting(true);
            return true;
          }}
          className="space-y-4"
        >
          {!usernameHidden && (
            <div>
              <label htmlFor="username" className="mb-1.5 block text-sm font-semibold text-slate-800">
                Email
              </label>
              <input
                id="username"
                name="username"
                type="email"
                autoComplete="username"
                defaultValue={login.username ?? ""}
                autoFocus
                required
                className={inputClass}
                placeholder="name@example.com"
              />
            </div>
          )}

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="password" className="block text-sm font-semibold text-slate-800">
                Mật khẩu
              </label>
              {realm.resetPasswordAllowed && (
                <a
                  href={url.loginResetCredentialsUrl}
                  className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 hover:underline"
                >
                  Quên mật khẩu?
                </a>
              )}
            </div>
            <div className="relative">
              <input
                id="password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                required
                className={`${inputClass} pr-11`}
                placeholder="Nhập mật khẩu"
              />
              <button
                type="button"
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute inset-y-0 right-0 flex items-center px-3 text-slate-500 hover:text-slate-700"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {fieldError && (
            <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
              {fieldError}
            </p>
          )}

          {realm.rememberMe && !usernameHidden && (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input
                id="rememberMe"
                name="rememberMe"
                type="checkbox"
                defaultChecked={Boolean(login.rememberMe)}
                className="h-4 w-4 rounded border-slate-300 text-[#0c8040] focus:ring-[#0c8040]"
              />
              Ghi nhớ đăng nhập
            </label>
          )}

          <input
            type="hidden"
            id="id-hidden-input"
            name="credentialId"
            value={auth.selectedCredential ?? ""}
          />

          <button
            type="submit"
            name="login"
            id="kc-login"
            disabled={submitting}
            className="min-h-12 w-full rounded-xl bg-[#0c8040] px-5 py-3 text-base font-semibold text-white transition hover:bg-emerald-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-700 disabled:cursor-wait disabled:opacity-60"
          >
            {submitting ? "Đang đăng nhập…" : "Đăng nhập"}
          </button>
        </form>
      )}

      {visibleProviders.length > 0 && (
        <div className="mt-6">
          <div className="relative flex items-center py-2">
            <div className="grow border-t border-slate-200" />
            <span className="mx-3 shrink text-xs font-medium uppercase tracking-wider text-slate-400">
              Hoặc
            </span>
            <div className="grow border-t border-slate-200" />
          </div>

          <div className="mt-3 space-y-2.5">
            {visibleProviders.map((provider) => (
              <a
                key={provider.alias}
                id={`social-${provider.alias}`}
                href={provider.loginUrl}
                className="flex min-h-12 w-full items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 no-underline shadow-sm transition hover:border-emerald-300 hover:bg-emerald-50/40"
              >
                {provider.providerId === "google" && <GoogleLogo />}
                <span>
                  {provider.providerId === "google"
                    ? "Tiếp tục với Google"
                    : `Đăng nhập bằng ${provider.displayName}`}
                </span>
              </a>
            ))}
          </div>
        </div>
      )}

      {!adminPortal && realm.registrationAllowed && !registrationDisabled && (
        <p className="mb-0 mt-6 text-center text-sm text-slate-600">
          Chưa có tài khoản?{" "}
          <a
            href={url.registrationUrl}
            className="font-semibold text-emerald-800 hover:underline"
          >
            Đăng ký ngay
          </a>
        </p>
      )}
    </Template>
  );
}
