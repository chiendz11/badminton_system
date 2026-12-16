import { Info as InfoIcon } from "lucide-react";
import type { KcContext } from "../KcContext";
import Template from "../Template";
import { translateKcMessage } from "../messages";

type InfoContext = Extract<KcContext, { pageId: "info.ftl" }>;

export default function Info({ kcContext }: { kcContext: InfoContext }) {
  const { messageHeader, message, skipLink, pageRedirectUri, actionUri, client, url } = kcContext;
  const href = actionUri ?? pageRedirectUri ?? client?.baseUrl ?? url.loginUrl;

  return (
    <Template
      kcContext={kcContext}
      title={messageHeader ? translateKcMessage(messageHeader) : "Thông báo"}
      subtitle={translateKcMessage(message.summary)}
      icon={<InfoIcon className="h-6 w-6" />}
    >
      {!skipLink && href && (
        <a
          href={href}
          className="flex min-h-12 w-full items-center justify-center rounded-xl bg-[#0c8040] px-5 py-3 text-base font-semibold text-white no-underline hover:bg-emerald-800"
        >
          Tiếp tục
        </a>
      )}
    </Template>
  );
}
