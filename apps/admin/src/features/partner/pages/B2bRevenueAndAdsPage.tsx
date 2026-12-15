import { useContext, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  BarChart3,
  CheckCircle2,
  Megaphone,
  Plus,
  Wallet,
  X,
} from "lucide-react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { ROLES } from "../../../shared/constants/roles.js";
import {
  createAdCampaign,
  getB2bRevenue,
  listAdCampaigns,
  updateAdCampaign,
  type AdCampaignPlacement,
} from "../api/b2bAndDisputes";
import { listNews } from "../../content/api/content.api.js";

function vnd(amount: number): string {
  return `${amount.toLocaleString("vi-VN")} đ`;
}

export default function B2bRevenueAndAdsPage() {
  const session = useContext(SessionContext) as {
    admin?: { role: string } | null;
  } | null;
  const isSuperAdmin = session?.admin?.role === ROLES.SUPER_ADMIN;
  const queryClient = useQueryClient();

  const [createOpen, setCreateOpen] = useState(false);
  const [partnerName, setPartnerName] = useState("");
  const [partnerContact, setPartnerContact] = useState("");
  const [title, setTitle] = useState("");
  const [contentNewsId, setContentNewsId] = useState("");
  const [summary, setSummary] = useState("");
  const [targetUrl, setTargetUrl] = useState("");
  const [placement, setPlacement] =
    useState<AdCampaignPlacement>("TOURNAMENT_SPOTLIGHT");
  const [startsAt, setStartsAt] = useState(() =>
    new Date().toISOString().slice(0, 16),
  );
  const [endsAt, setEndsAt] = useState(() =>
    new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 16),
  );
  const [feeAmount, setFeeAmount] = useState("2000000");

  const revenueQuery = useQuery({
    queryKey: ["admin", "revenue", "b2b"],
    enabled: isSuperAdmin,
    queryFn: getB2bRevenue,
  });

  const adsQuery = useQuery({
    queryKey: ["admin", "ad-campaigns"],
    enabled: isSuperAdmin,
    queryFn: listAdCampaigns,
  });

  const publishedNewsQuery = useQuery({
    queryKey: ["admin", "published-news-options"],
    enabled: isSuperAdmin && createOpen,
    retry: false,
    queryFn: async () => {
      try {
        const page = await listNews({ status: "PUBLISHED", limit: 50 });
        return Array.isArray(page?.items) ? page.items : [];
      } catch {
        return [];
      }
    },
  });

  const createMutation = useMutation({
    mutationFn: createAdCampaign,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "ad-campaigns"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "revenue", "b2b"] });
      setCreateOpen(false);
      setPartnerName("");
      setTitle("");
      setContentNewsId("");
      setSummary("");
      setTargetUrl("");
      toast.success("Đã tạo chiến dịch PR/Quảng cáo mới.");
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message || "Không thể tạo chiến dịch PR.",
      );
    },
  });

  const patchMutation = useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: Parameters<typeof updateAdCampaign>[1];
    }) => updateAdCampaign(id, patch),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "ad-campaigns"] });
      void queryClient.invalidateQueries({ queryKey: ["admin", "revenue", "b2b"] });
      toast.success("Đã cập nhật chiến dịch PR.");
    },
  });

  if (!isSuperAdmin) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-10">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-800 text-sm">
          Chỉ Super Admin mới có quyền xem Báo cáo Doanh thu B2B & Quản lý PR.
        </div>
      </main>
    );
  }

  const summaryData = revenueQuery.data?.summary;
  const monthly = revenueQuery.data?.monthlyBreakdown ?? [];
  const campaigns = adsQuery.data?.items ?? [];

  function handleCreate(e: FormEvent) {
    e.preventDefault();
    createMutation.mutate({
      partnerName: partnerName.trim(),
      ...(partnerContact.trim() ? { partnerContact: partnerContact.trim() } : {}),
      ...(contentNewsId ? { contentNewsId } : {}),
      title: title.trim(),
      ...(summary.trim() ? { summary: summary.trim() } : {}),
      ...(targetUrl.trim() ? { targetUrl: targetUrl.trim() } : {}),
      placement,
      startsAt: new Date(startsAt).toISOString(),
      endsAt: new Date(endsAt).toISOString(),
      feeAmount: Number(feeAmount) || 0,
      paymentStatus: "PAID",
    });
  }

  return (
    <main className="mx-auto max-w-7xl px-4 sm:px-6 py-8 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <BarChart3 size={22} className="text-emerald-600" aria-hidden="true" />
            <span>Doanh thu B2B & Chiến dịch PR / Giải đấu</span>
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Tổng hợp doanh thu gói thuê bao SaaS của chủ sân và phí tài trợ
            PR/Banner trên nền tảng.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer"
        >
          <Plus size={16} aria-hidden="true" />
          <span>Tạo chiến dịch PR có phí</span>
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>DOANH THU GÓI SAAS</span>
            <Wallet size={16} className="text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {summaryData ? vnd(summaryData.subscriptionRevenueVnd) : "…"}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {summaryData?.paidInvoicesCount ?? 0} hóa đơn đã thu ·{" "}
            {summaryData?.activeSubscriptionsCount ?? 0} cơ sở đang hoạt động
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500">
            <span>DOANH THU PR & GIẢI ĐẤU</span>
            <Megaphone size={16} className="text-amber-600" />
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {summaryData ? vnd(summaryData.adCampaignRevenueVnd) : "…"}
          </div>
          <div className="text-xs text-slate-500 mt-1">
            {summaryData?.paidCampaignsCount ?? 0} hợp đồng PR đã thanh toán
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-5 shadow-xs">
          <div className="text-xs font-semibold text-emerald-800">
            TỔNG DOANH THU B2B
          </div>
          <div className="mt-2 text-2xl font-bold text-emerald-700">
            {summaryData ? vnd(summaryData.totalB2bRevenueVnd) : "…"}
          </div>
          <div className="text-xs text-emerald-700 mt-1">
            Không thu hoa hồng từ đơn đặt sân B2C của chủ sân
          </div>
        </div>
      </div>

      {/* Monthly breakdown */}
      {monthly.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Tháng</th>
                <th className="px-4 py-3">Thuê bao SaaS</th>
                <th className="px-4 py-3">Phí PR / Banner</th>
                <th className="px-4 py-3">Tổng B2B</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {monthly.map((row) => (
                <tr key={row.month}>
                  <td className="px-4 py-2.5 font-semibold">{row.month}</td>
                  <td className="px-4 py-2.5">{vnd(row.subscriptionRevenueVnd)}</td>
                  <td className="px-4 py-2.5">{vnd(row.adCampaignRevenueVnd)}</td>
                  <td className="px-4 py-2.5 font-bold text-emerald-700">
                    {vnd(row.totalRevenueVnd)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Campaigns list */}
      <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
        <div className="px-5 py-4 border-b border-slate-200 font-bold text-slate-900">
          Danh sách chiến dịch PR & Banner
        </div>
        {campaigns.length === 0 ? (
          <div className="p-6 text-sm text-slate-500">
            Chưa có chiến dịch PR nào.
          </div>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Chiến dịch & Đối tác</th>
                <th className="px-4 py-3">Vị trí / Thời gian</th>
                <th className="px-4 py-3">Phí PR</th>
                <th className="px-4 py-3">Trạng thái</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {campaigns.map((camp) => (
                <tr key={camp.id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">
                      {camp.title}
                    </div>
                    <div className="text-xs text-slate-500">
                      {camp.partnerName}
                      {camp.partnerContact ? ` · ${camp.partnerContact}` : ""}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    <div>{camp.placement}</div>
                    <div>
                      {new Date(camp.startsAt).toLocaleDateString("vi-VN")} –{" "}
                      {new Date(camp.endsAt).toLocaleDateString("vi-VN")}
                    </div>
                  </td>
                  <td className="px-4 py-3 font-semibold">{vnd(camp.feeAmount)}</td>
                  <td className="px-4 py-3 text-xs">
                    <span
                      className={`px-2 py-0.5 rounded-full font-semibold ${
                        camp.paymentStatus === "PAID"
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {camp.paymentStatus}
                    </span>{" "}
                    · {camp.isActive ? "Đang bật" : "Đang ẩn"}
                  </td>
                  <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                    {camp.paymentStatus === "PENDING" && (
                      <button
                        type="button"
                        onClick={() =>
                          patchMutation.mutate({
                            id: camp.id,
                            patch: { paymentStatus: "PAID" },
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                      >
                        <CheckCircle2 size={12} />
                        <span>Đã thu tiền</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        patchMutation.mutate({
                          id: camp.id,
                          patch: { isActive: !camp.isActive },
                        })
                      }
                      className="px-2.5 py-1 rounded-lg border border-slate-200 text-xs cursor-pointer"
                    >
                      {camp.isActive ? "Tạm ẩn" : "Hiển thị"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {createOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleCreate}
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-lg text-slate-900">
                Tạo chiến dịch PR / Tài trợ giải đấu
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <input
              required
              placeholder="Tên đối tác / BTC giải đấu *"
              value={partnerName}
              onChange={(e) => setPartnerName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <select
              aria-label="Gắn bài viết tin tức/giải đấu (tùy chọn)"
              value={contentNewsId}
              onChange={(e) => {
                const newsId = e.target.value;
                setContentNewsId(newsId);
                const matched = (publishedNewsQuery.data ?? []).find(
                  (n: { id: string; title?: string; summary?: string }) => n.id === newsId,
                );
                if (matched) {
                  if (!title.trim() && matched.title) setTitle(matched.title);
                  if (!summary.trim() && matched.summary) setSummary(matched.summary);
                }
              }}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="">-- Gắn bài Tin tức/Sự kiện đã duyệt (tùy chọn) --</option>
              {(publishedNewsQuery.data ?? []).map(
                (n: { id: string; title: string }) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ),
              )}
            </select>
            <input
              required
              placeholder="Tiêu đề chiến dịch PR *"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={placement}
                onChange={(e) =>
                  setPlacement(e.target.value as AdCampaignPlacement)
                }
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="TOURNAMENT_SPOTLIGHT">Giải đấu nổi bật</option>
                <option value="HOME_BANNER">Banner trang chủ</option>
                <option value="CENTER_FEATURED">Cụm sân nổi bật</option>
              </select>
              <input
                type="number"
                min={0}
                required
                placeholder="Phí PR (VND)"
                value={feeAmount}
                onChange={(e) => setFeeAmount(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="datetime-local"
                required
                value={startsAt}
                onChange={(e) => setStartsAt(e.target.value)}
                className="rounded-xl border border-slate-300 px-2.5 py-2 text-xs"
              />
              <input
                type="datetime-local"
                required
                value={endsAt}
                onChange={(e) => setEndsAt(e.target.value)}
                className="rounded-xl border border-slate-300 px-2.5 py-2 text-xs"
              />
            </div>
            <input
              placeholder="Liên hệ đối tác (SĐT/Email)"
              value={partnerContact}
              onChange={(e) => setPartnerContact(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              placeholder="Link đích khi bấm (tùy chọn)"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <textarea
              rows={2}
              placeholder="Tóm tắt nội dung PR..."
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-sm cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={createMutation.isPending}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
              >
                Lưu & Ghi nhận đã thu phí
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
