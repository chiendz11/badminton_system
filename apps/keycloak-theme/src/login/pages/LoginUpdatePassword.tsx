import { useState } from "react";
import { LockKeyhole } from "lucide-react";
import type { KcContext } from "../KcContext";
import Template from "../Template";
import { translateKcMessage } from "../messages";

type UpdatePasswordContext = Extract<KcContext, { pageId: "login-update-password.ftl" }>;

const inputClass =
  "min-h-12 w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#0c8040]";

export default function LoginUpdatePassword({ kcContext }: { kcContext: UpdatePasswordContext }) {
  const { url, messagesPerField, isAppInitiatedAction } = kcContext;
  const [submitting, setSubmitting] = useState(false);

  const errNew = messagesPerField.existsError("password")
    ? translateKcMessage(messagesPerField.get("password"))
    : "";
  const errConfirm = messagesPerField.existsError("password-confirm")
    ? translateKcMessage(messagesPerField.get("password-confirm"))
    : "";

  return (
    <Template
      kcContext={kcContext}
      title="Đổi mật khẩu"
      subtitle="Thiết lập mật khẩu mới an toàn cho tài khoản của bạn."
      icon={<LockKeyhole className="h-6 w-6" />}
    >
      <form
        id="kc-passwd-update-form"
        action={url.loginAction}
        method="post"
        onSubmit={() => {
          setSubmitting(true);
          return true;
        }}
        className="space-y-4"
      >
        <div>
          <label htmlFor="password-new" className="mb-1.5 block text-sm font-semibold text-slate-800">
            Mật khẩu mới
          </label>
          <input
            id="password-new"
            name="password-new"
            type="password"
            autoComplete="new-password"
            autoFocus
            required
            className={inputClass}
            placeholder="Nhập mật khẩu mới"
          />
          {errNew && <p className="mt-1 text-xs text-red-700">{errNew}</p>}
        </div>

        <div>
          <label htmlFor="password-confirm" className="mb-1.5 block text-sm font-semibold text-slate-800">
            Xác nhận mật khẩu mới
          </label>
          <input
            id="password-confirm"
            name="password-confirm"
            type="password"
            autoComplete="new-password"
            required
            className={inputClass}
            placeholder="Nhập lại mật khẩu mới"
          />
          {errConfirm && <p className="mt-1 text-xs text-red-700">{errConfirm}</p>}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="min-h-12 w-full rounded-xl bg-[#0c8040] px-5 py-3 text-base font-semibold text-white transition hover:bg-emerald-800 disabled:opacity-60"
        >
          {submitting ? "Đang cập nhật…" : "Cập nhật mật khẩu"}
        </button>

        {isAppInitiatedAction && (
          <button
            type="submit"
            name="cancel-aia"
            value="true"
            formNoValidate
            className="min-h-11 w-full rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            Hủy
          </button>
        )}
      </form>
    </Template>
  );
}
