import { useState } from "react";
import { UserPlus } from "lucide-react";
import type { KcContext } from "../KcContext";
import Template from "../Template";
import { isAdminClient } from "../i18n";
import { translateKcMessage } from "../messages";

type RegisterPageContext = Extract<KcContext, { pageId: "register.ftl" }>;

const inputClass =
  "min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0c8040]";

export default function Register({ kcContext }: { kcContext: RegisterPageContext }) {
  const { url, realm, profile, passwordRequired, messagesPerField } = kcContext;
  const adminPortal = isAdminClient(kcContext);
  const [submitting, setSubmitting] = useState(false);

  const attr = (name: string) => profile?.attributesByName?.[name]?.value ?? "";
  const fieldErr = (name: string) =>
    messagesPerField.existsError(name) ? translateKcMessage(messagesPerField.get(name)) : "";

  if (adminPortal) {
    return (
      <Template
        kcContext={kcContext}
        title="Không hỗ trợ tự đăng ký"
        subtitle="Tài khoản quản lý và nhân viên được cấp bởi Quản trị viên hoặc Quản lý trung tâm."
      >
        <a
          href={url.loginUrl}
          className="flex min-h-12 w-full items-center justify-center rounded-xl bg-[#0c8040] px-5 py-3 text-base font-semibold text-white no-underline hover:bg-emerald-800"
        >
          Quay lại đăng nhập
        </a>
      </Template>
    );
  }

  return (
    <Template
      kcContext={kcContext}
      title="Đăng ký tài khoản"
      subtitle="Tạo tài khoản Đặt Sân 247 để đặt sân nhanh chóng và nhận thông báo."
      icon={<UserPlus className="h-6 w-6" />}
    >
      <form
        id="kc-register-form"
        action={url.registrationAction}
        method="post"
        onSubmit={() => {
          setSubmitting(true);
          return true;
        }}
        className="space-y-4"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="lastName" className="mb-1.5 block text-sm font-semibold text-slate-800">
              Họ
            </label>
            <input
              id="lastName"
              name="lastName"
              type="text"
              defaultValue={attr("lastName")}
              autoComplete="family-name"
              required
              className={inputClass}
              placeholder="Nguyễn"
            />
            {fieldErr("lastName") && (
              <p className="mt-1 text-xs text-red-700">{fieldErr("lastName")}</p>
            )}
          </div>
          <div>
            <label htmlFor="firstName" className="mb-1.5 block text-sm font-semibold text-slate-800">
              Tên
            </label>
            <input
              id="firstName"
              name="firstName"
              type="text"
              defaultValue={attr("firstName")}
              autoComplete="given-name"
              required
              className={inputClass}
              placeholder="Văn A"
            />
            {fieldErr("firstName") && (
              <p className="mt-1 text-xs text-red-700">{fieldErr("firstName")}</p>
            )}
          </div>
        </div>

        <div>
          <label htmlFor="email" className="mb-1.5 block text-sm font-semibold text-slate-800">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            defaultValue={attr("email")}
            autoComplete="email"
            required
            className={inputClass}
            placeholder="name@example.com"
          />
          {fieldErr("email") && (
            <p className="mt-1 text-xs text-red-700">{fieldErr("email")}</p>
          )}
        </div>

        {!realm.registrationEmailAsUsername && (
          <div>
            <label htmlFor="username" className="mb-1.5 block text-sm font-semibold text-slate-800">
              Tên đăng nhập
            </label>
            <input
              id="username"
              name="username"
              type="text"
              defaultValue={attr("username")}
              autoComplete="username"
              required
              className={inputClass}
            />
            {fieldErr("username") && (
              <p className="mt-1 text-xs text-red-700">{fieldErr("username")}</p>
            )}
          </div>
        )}

        {passwordRequired && (
          <>
            <div>
              <label htmlFor="password" className="mb-1.5 block text-sm font-semibold text-slate-800">
                Mật khẩu
              </label>
              <input
                id="password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                className={inputClass}
                placeholder="Tối thiểu 8 ký tự"
              />
              {fieldErr("password") && (
                <p className="mt-1 text-xs text-red-700">{fieldErr("password")}</p>
              )}
            </div>
            <div>
              <label htmlFor="password-confirm" className="mb-1.5 block text-sm font-semibold text-slate-800">
                Xác nhận mật khẩu
              </label>
              <input
                id="password-confirm"
                name="password-confirm"
                type="password"
                autoComplete="new-password"
                required
                className={inputClass}
                placeholder="Nhập lại mật khẩu"
              />
              {fieldErr("password-confirm") && (
                <p className="mt-1 text-xs text-red-700">{fieldErr("password-confirm")}</p>
              )}
            </div>
          </>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="min-h-12 w-full rounded-xl bg-[#0c8040] px-5 py-3 text-base font-semibold text-white transition hover:bg-emerald-800 disabled:cursor-wait disabled:opacity-60"
        >
          {submitting ? "Đang tạo tài khoản…" : "Đăng ký"}
        </button>
      </form>

      <p className="mb-0 mt-6 text-center text-sm text-slate-600">
        Đã có tài khoản?{" "}
        <a href={url.loginUrl} className="font-semibold text-emerald-800 hover:underline">
          Đăng nhập
        </a>
      </p>
    </Template>
  );
}
