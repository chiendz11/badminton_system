import type { ReactNode } from "react";
import { ShieldCheck } from "lucide-react";
import type { KcContext } from "./KcContext";
import { isAdminClient } from "./i18n";
import { translateKcMessage } from "./messages";

type TemplateProps = {
  kcContext: KcContext;
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  children: ReactNode;
};

const bannerStyles: Record<"success" | "warning" | "error" | "info", string> = {
  success: "border-emerald-200 bg-emerald-50 text-emerald-900",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  error: "border-red-200 bg-red-50 text-red-800",
  info: "border-sky-200 bg-sky-50 text-sky-900",
};

export default function Template({
  kcContext,
  title,
  subtitle,
  icon,
  children,
}: TemplateProps) {
  const adminPortal = isAdminClient(kcContext);
  const { message, isAppInitiatedAction } = kcContext;
  const translatedMessage = message ? translateKcMessage(message.summary) : "";

  return (
    <main className="grid min-h-dvh place-items-center bg-gradient-to-br from-emerald-50 via-white to-teal-50 px-4 py-10 text-slate-900">
      <section
        aria-labelledby="kc-page-title"
        className="w-full max-w-md rounded-3xl border border-emerald-100 bg-white p-6 shadow-xl shadow-emerald-900/5 sm:p-9"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="text-lg font-extrabold tracking-tight text-emerald-800">
            ĐẶT SÂN <span className="text-emerald-600">247</span>
          </div>
          {adminPortal && (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold tracking-wide text-emerald-800">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              ADMIN
            </span>
          )}
        </div>

        {icon && (
          <div
            className="mb-4 mt-6 grid h-12 w-12 place-items-center rounded-xl bg-emerald-100 text-emerald-800"
            aria-hidden="true"
          >
            {icon}
          </div>
        )}

        <div className={icon ? "" : "mt-6"}>
          <h1
            id="kc-page-title"
            className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl"
          >
            {title}
          </h1>
          {subtitle && (
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              {subtitle}
            </p>
          )}
        </div>

        {message && (message.type !== "warning" || !isAppInitiatedAction) && translatedMessage && (
          <div
            role={message.type === "error" ? "alert" : "status"}
            className={`mt-5 rounded-xl border px-4 py-3 text-sm leading-relaxed ${bannerStyles[message.type]}`}
          >
            {translatedMessage}
          </div>
        )}

        <div className="mt-6">{children}</div>
      </section>
    </main>
  );
}
