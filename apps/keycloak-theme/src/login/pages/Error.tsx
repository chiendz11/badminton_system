import { AlertTriangle } from "lucide-react";
import type { KcContext } from "../KcContext";
import Template from "../Template";
import { translateKcMessage } from "../messages";

type ErrorContext = Extract<KcContext, { pageId: "error.ftl" }>;

export default function ErrorPage({ kcContext }: { kcContext: ErrorContext }) {
  const { message, client, skipLink, url } = kcContext;
  const backHref = client?.baseUrl ?? url.loginRestartFlowUrl ?? url.loginUrl;

  return (
    <Template
      kcContext={kcContext}
      title="Không thể hoàn tất yêu cầu"
      subtitle={translateKcMessage(message.summary)}
      icon={<AlertTriangle className="h-6 w-6 text-red-700" />}
    >
      {!skipLink && backHref && (
        <a
          href={backHref}
          className="flex min-h-12 w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-5 py-3 text-base font-semibold text-slate-800 no-underline hover:bg-slate-50"
        >
          Quay lại ứng dụng
        </a>
      )}
    </Template>
  );
}
