import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Megaphone } from "lucide-react";
import { fetchActiveAdCampaigns } from "../api/trust";

export default function AdCampaignBanner() {
  const query = useQuery({
    queryKey: ["public", "ad-campaigns", "active"],
    queryFn: () => fetchActiveAdCampaigns(),
    retry: false,
  });

  const campaigns = query.data ?? [];
  if (campaigns.length === 0) return null;

  return (
    <section
      aria-label="Giải đấu và tài trợ nổi bật"
      className="mx-auto max-w-6xl px-4 py-8"
    >
      <div className="flex items-center gap-2 text-emerald-700 font-bold text-sm uppercase tracking-wider mb-4">
        <Megaphone size={16} aria-hidden="true" />
        <span>Giải đấu & Cụm sân nổi bật</span>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {campaigns.slice(0, 4).map((ad) => (
          <div
            key={ad.id}
            className="rounded-2xl border border-emerald-200/80 bg-gradient-to-br from-emerald-50 via-white to-amber-50/40 p-5 shadow-xs flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between gap-2 text-xs text-emerald-700 font-semibold">
                <span>{ad.partnerName}</span>
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800">
                  {ad.placement === "TOURNAMENT_SPOTLIGHT"
                    ? "Giải đấu PR"
                    : "Đối tác nổi bật"}
                </span>
              </div>
              <h3 className="mt-2 text-lg font-bold text-slate-900">
                {ad.title}
              </h3>
              {ad.summary && (
                <p className="mt-1.5 text-sm text-slate-600 line-clamp-2">
                  {ad.summary}
                </p>
              )}
            </div>
            {ad.targetUrl && (
              <a
                href={ad.targetUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline"
              >
                <span>Xem chi tiết</span>
                <ArrowUpRight size={14} aria-hidden="true" />
              </a>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
