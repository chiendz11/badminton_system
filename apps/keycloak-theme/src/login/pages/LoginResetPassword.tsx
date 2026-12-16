import { useState } from "react";
import { KeyRound } from "lucide-react";
import type { KcContext } from "../KcContext";
import Template from "../Template";
import { translateKcMessage } from "../messages";

type ResetPasswordContext = Extract<KcContext, { pageId: "login-reset-password.ftl" }>;

export default function LoginResetPassword({ kcContext }: { kcContext: ResetPasswordContext }) {
  const { url, auth, messagesPerField } = kcContext;
  const [submitting, setSubmitting] = useState(false);
  const error = messagesPerField.existsError("username")
    ? translateKcMessage(messagesPerField.get("username"))
    : "";

  return (
    <Template
      kcContext={kcContext}
      title="Quên mật khẩu"
      subtitle="Nhập địa chỉ email tài khoản để nhận hướng dẫn đặt lại mật khẩu."
      icon={<KeyRound className="h-6 w-6" />}
    >
      <form
        id="kc-reset-password-form"
        action={url.loginResetCredentialsUrl}
        method="post"
        onSubmit={() => {
          setSubmitting(true);
          return true;
        }}
        className="space-y-4"
      >
        <div>
          <label htmlFor="username" className="mb-1.5 block text-sm font-semibold text-slate-800">
            Email tài khoản
          </label>
          <input
            id="username"
            name="username"
            type="email"
            autoFocus
            required
            defaultValue={auth.attemptedUsername ?? ""}
            className="min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0c8040]"
            placeholder="name@example.com"
          />
          {error && <p className="mt-1 text-xs text-red-700">{error}</p>}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="min-h-12 w-full rounded-xl bg-[#0c8040] px-5 py-3 text-base font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-60"
        >
          {submitting ? "Đang gửi yêu cầu…" : "Gửi hướng dẫn đặt lại"}
        </button>
      </form>

      <p className="mb-0 mt-6 text-center text-sm text-slate-600">
        <a href={url.loginUrl} className="font-semibold text-emerald-800 hover:underline">
          Quay lại đăng nhập
        </a>
      </p>
    </Template>
  );
}
