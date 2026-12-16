import { MailCheck } from "lucide-react";
import type { KcContext } from "../KcContext";
import Template from "../Template";

type VerifyEmailContext = Extract<KcContext, { pageId: "login-verify-email.ftl" }>;

export default function LoginVerifyEmail({ kcContext }: { kcContext: VerifyEmailContext }) {
  const { url, user } = kcContext;

  return (
    <Template
      kcContext={kcContext}
      title="Xác minh email"
      subtitle={
        user?.email
          ? `Chúng tôi đã gửi liên kết xác minh tới ${user.email}. Vui lòng mở hộp thư và bấm vào liên kết để kích hoạt tài khoản.`
          : "Vui lòng kiểm tra hộp thư để xác minh địa chỉ email của bạn."
      }
      icon={<MailCheck className="h-6 w-6" />}
    >
      <div className="space-y-3">
        <a
          href={url.loginAction}
          className="flex min-h-12 w-full items-center justify-center rounded-xl bg-[#0c8040] px-5 py-3 text-sm font-semibold text-white no-underline hover:bg-emerald-800"
        >
          Gửi lại email xác minh
        </a>
        <a
          href={url.loginUrl}
          className="flex min-h-11 w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 no-underline hover:bg-slate-50"
        >
          Quay lại đăng nhập
        </a>
      </div>
    </Template>
  );
}
