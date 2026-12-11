import { useContext, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Plus,
  Rocket,
  ShieldAlert,
  Sparkles,
  X,
} from "lucide-react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { ALL_BRANCHES, useBranch } from "../../../shared/branch/BranchContext";
import { ROLES } from "../../../shared/constants/roles.js";
import {
  checkoutCenterSubscription,
  createSubscriptionPlan,
  getCenterSubscription,
  listAllCenterSubscriptions,
  listMyBranchApplications,
  listSubscriptionPlans,
  publishCenter,
  submitBranchApplication,
  updateSubscriptionPlan,
  type CenterSubscriptionStatus,
  type SubscriptionBillingCycle,
} from "../api/partnerSubscriptions";

function formatVnd(amount: number): string {
  return `${amount.toLocaleString("vi-VN")} đ`;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("vi-VN");
}

const SUB_STATUS_BADGE: Record<CenterSubscriptionStatus, string> = {
  TRIAL: "bg-sky-50 text-sky-700 border-sky-200",
  ACTIVE: "bg-emerald-50 text-emerald-700 border-emerald-200",
  PENDING_PAYMENT: "bg-amber-50 text-amber-800 border-amber-200",
  PAST_DUE: "bg-orange-50 text-orange-800 border-orange-200",
  SUSPENDED: "bg-rose-50 text-rose-700 border-rose-200",
};

const SUB_STATUS_LABEL: Record<CenterSubscriptionStatus, string> = {
  TRIAL: "Đang dùng thử",
  ACTIVE: "Đang hoạt động",
  PENDING_PAYMENT: "Chờ thanh toán kích hoạt",
  PAST_DUE: "Quá hạn (trong ân hạn)",
  SUSPENDED: "Tạm ẩn do hết hạn",
};

export default function SubscriptionManagementPage() {
  const session = useContext(SessionContext) as {
    admin?: { userId: string; role: string } | null;
  } | null;
  const role = session?.admin?.role;
  const isSuperAdmin = role === ROLES.SUPER_ADMIN;
  const isManager = role === ROLES.CENTER_MANAGER;
  const branchCtx = useBranch();
  const queryClient = useQueryClient();

  const branches = branchCtx?.branches ?? [];
  const selectedBranchId = branchCtx?.selectedBranchId ?? ALL_BRANCHES;
  const targetCenterId =
    selectedBranchId !== ALL_BRANCHES
      ? selectedBranchId
      : (branches[0]?.centerId ?? "");

  // Super Admin state
  const [adminTab, setAdminTab] = useState<"plans" | "subscriptions">("plans");
  const [planModalOpen, setPlanModalOpen] = useState(false);
  const [newPlanCode, setNewPlanCode] = useState("");
  const [newPlanName, setNewPlanName] = useState("");
  const [newPlanCycle, setNewPlanCycle] =
    useState<SubscriptionBillingCycle>("MONTHLY");
  const [newPlanPrice, setNewPlanPrice] = useState("500000");
  const [newPlanDays, setNewPlanDays] = useState("30");
  const [newPlanDesc, setNewPlanDesc] = useState("");

  // Manager branch request modal state
  const [branchModalOpen, setBranchModalOpen] = useState(false);
  const [branchName, setBranchName] = useState("");
  const [branchAddress, setBranchAddress] = useState("");
  const [branchPhone, setBranchPhone] = useState("");
  const [branchCourts, setBranchCourts] = useState("6");
  const [branchNotes, setBranchNotes] = useState("");

  const plansQuery = useQuery({
    queryKey: ["admin", "subscription-plans", isSuperAdmin],
    enabled: Boolean(isSuperAdmin || isManager),
    queryFn: () => listSubscriptionPlans(isSuperAdmin),
  });

  const allSubsQuery = useQuery({
    queryKey: ["admin", "subscriptions", "all"],
    enabled: isSuperAdmin && adminTab === "subscriptions",
    queryFn: () => listAllCenterSubscriptions(),
  });

  const centerSubQuery = useQuery({
    queryKey: ["admin", "center-subscription", targetCenterId],
    enabled: Boolean(isManager && targetCenterId),
    queryFn: () => getCenterSubscription(targetCenterId),
  });

  const myBranchAppsQuery = useQuery({
    queryKey: ["admin", "partner-applications", "mine"],
    enabled: isManager,
    queryFn: listMyBranchApplications,
  });

  const createPlanMutation = useMutation({
    mutationFn: createSubscriptionPlan,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["admin", "subscription-plans"],
      });
      setPlanModalOpen(false);
      setNewPlanCode("");
      setNewPlanName("");
      setNewPlanDesc("");
      toast.success("Đã tạo gói dịch vụ SaaS mới.");
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(apiErr?.response?.data?.message || "Không thể tạo gói SaaS.");
    },
  });

  const togglePlanMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      updateSubscriptionPlan(id, { isActive }),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["admin", "subscription-plans"],
      });
      toast.success("Đã cập nhật trạng thái gói.");
    },
  });

  const checkoutMutation = useMutation({
    mutationFn: ({ centerId, planId }: { centerId: string; planId: string }) =>
      checkoutCenterSubscription(centerId, { planId }),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({
        queryKey: ["admin", "center-subscription", targetCenterId],
      });
      if (res.checkoutUrl && typeof window !== "undefined") {
        window.open(res.checkoutUrl, "_blank", "noopener,noreferrer");
      }
      toast.success("Đã tạo link thanh toán PayOS gia hạn gói SaaS.");
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message ||
          "Không thể tạo giao dịch PayOS cho gói SaaS.",
      );
    },
  });

  const publishMutation = useMutation({
    mutationFn: publishCenter,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["admin", "center-subscription", targetCenterId],
      });
      toast.success("Cụm sân đã được công khai lên website đặt sân!");
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message ||
          "Cụm sân chưa đủ điều kiện mở bán.",
      );
    },
  });

  const branchMutation = useMutation({
    mutationFn: submitBranchApplication,
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["admin", "partner-applications", "mine"],
      });
      setBranchModalOpen(false);
      setBranchName("");
      setBranchAddress("");
      setBranchPhone("");
      setBranchNotes("");
      toast.success("Đã gửi yêu cầu mở thêm chi nhánh tới Super Admin.");
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message ||
          "Không thể gửi yêu cầu mở thêm chi nhánh.",
      );
    },
  });

  if (!isSuperAdmin && !isManager) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-10">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-800 text-sm">
          Tài khoản Nhân viên quầy không có quyền truy cập gói thuê bao SaaS.
        </div>
      </main>
    );
  }

  const plans = plansQuery.data ?? [];

  const handleCreatePlan = (e: FormEvent) => {
    e.preventDefault();
    createPlanMutation.mutate({
      code: newPlanCode.trim().toUpperCase(),
      name: newPlanName.trim(),
      description: newPlanDesc.trim(),
      billingCycle: newPlanCycle,
      priceVnd: Number(newPlanPrice) || 0,
      durationDays: Number(newPlanDays) || 30,
      isActive: true,
    });
  };

  const handleBranchSubmit = (e: FormEvent) => {
    e.preventDefault();
    branchMutation.mutate({
      centerName: branchName.trim(),
      address: branchAddress.trim(),
      applicantPhone: branchPhone.trim(),
      totalCourts: Number(branchCourts) || 4,
      ...(branchNotes.trim() ? { notes: branchNotes.trim() } : {}),
    });
  };

  if (isSuperAdmin) {
    const subs = allSubsQuery.data?.items ?? [];
    return (
      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
              <CreditCard size={22} className="text-emerald-600" aria-hidden="true" />
              <span>Quản lý Gói SaaS & Thuê bao Cơ sở</span>
            </h1>
            <p className="text-sm text-slate-600 mt-1">
              Cấu hình bảng giá B2B và giám sát hạn sử dụng của từng cụm sân.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setAdminTab("plans")}
              className={`px-4 py-2 rounded-xl text-sm font-medium border cursor-pointer ${
                adminTab === "plans"
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-white text-slate-700 border-slate-200"
              }`}
            >
              Gói dịch vụ SaaS
            </button>
            <button
              type="button"
              onClick={() => setAdminTab("subscriptions")}
              className={`px-4 py-2 rounded-xl text-sm font-medium border cursor-pointer ${
                adminTab === "subscriptions"
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-white text-slate-700 border-slate-200"
              }`}
            >
              Thuê bao cơ sở
            </button>
          </div>
        </div>

        {adminTab === "plans" ? (
          <div>
            <div className="flex justify-end mb-4">
              <button
                type="button"
                onClick={() => setPlanModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer"
              >
                <Plus size={16} aria-hidden="true" />
                <span>Tạo gói SaaS</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {plans.map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <code className="text-xs font-mono text-slate-500">
                        {p.code}
                      </code>
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                          p.isActive
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-500"
                        }`}
                      >
                        {p.isActive ? "Đang bật" : "Đã tắt"}
                      </span>
                    </div>
                    <h3 className="mt-2 font-bold text-slate-900">{p.name}</h3>
                    <div className="mt-1 text-xl font-bold text-emerald-700">
                      {formatVnd(p.priceVnd)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {p.billingCycle} · {p.durationDays} ngày
                    </div>
                    {p.description && (
                      <p className="mt-2 text-xs text-slate-600">
                        {p.description}
                      </p>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      togglePlanMutation.mutate({
                        id: p.id,
                        isActive: !p.isActive,
                      })
                    }
                    className="mt-4 w-full py-1.5 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    {p.isActive ? "Tạm ẩn gói" : "Kích hoạt lại"}
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Cụm sân</th>
                  <th className="px-4 py-3">Gói</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3">Hết hạn</th>
                  <th className="px-4 py-3">Hạn ân hạn</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {subs.map((sub) => (
                  <tr key={sub.id}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">
                        {sub.center?.name || sub.centerId}
                      </div>
                      <div className="text-xs text-slate-500">
                        {sub.center?.isActive ? "Đang mở bán" : "Đang ẩn"}
                      </div>
                    </td>
                    <td className="px-4 py-3">{sub.plan.name}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-xs font-semibold border ${SUB_STATUS_BADGE[sub.status]}`}
                      >
                        {SUB_STATUS_LABEL[sub.status]}
                      </span>
                    </td>
                    <td className="px-4 py-3">{formatDate(sub.endsAt)}</td>
                    <td className="px-4 py-3">{formatDate(sub.graceEndsAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {planModalOpen && (
          <div
            role="dialog"
            aria-modal="true"
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          >
            <form
              onSubmit={handleCreatePlan}
              className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-lg text-slate-900">
                  Tạo gói SaaS mới
                </h2>
                <button
                  type="button"
                  onClick={() => setPlanModalOpen(false)}
                  className="text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X size={18} />
                </button>
              </div>
              <input
                required
                placeholder="Mã gói (VD: MONTHLY_VIP)"
                value={newPlanCode}
                onChange={(e) => setNewPlanCode(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                required
                placeholder="Tên gói hiển thị"
                value={newPlanName}
                onChange={(e) => setNewPlanName(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={newPlanCycle}
                  onChange={(e) =>
                    setNewPlanCycle(e.target.value as SubscriptionBillingCycle)
                  }
                  className="rounded-xl border border-slate-300 px-2 py-2 text-sm bg-white"
                >
                  <option value="TRIAL">TRIAL</option>
                  <option value="MONTHLY">MONTHLY</option>
                  <option value="QUARTERLY">QUARTERLY</option>
                  <option value="YEARLY">YEARLY</option>
                </select>
                <input
                  type="number"
                  min={0}
                  required
                  value={newPlanPrice}
                  onChange={(e) => setNewPlanPrice(e.target.value)}
                  placeholder="Giá VND"
                  className="rounded-xl border border-slate-300 px-2 py-2 text-sm"
                />
                <input
                  type="number"
                  min={1}
                  required
                  value={newPlanDays}
                  onChange={(e) => setNewPlanDays(e.target.value)}
                  placeholder="Số ngày"
                  className="rounded-xl border border-slate-300 px-2 py-2 text-sm"
                />
              </div>
              <textarea
                rows={2}
                placeholder="Mô tả quyền lợi..."
                value={newPlanDesc}
                onChange={(e) => setNewPlanDesc(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPlanModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={createPlanMutation.isPending}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
                >
                  Tạo gói
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
    );
  }

  // Manager view
  const detail = centerSubQuery.data;
  const sub = detail?.subscription;
  const readiness = detail?.publishReadiness;
  const invoices = detail?.invoices ?? [];
  const branchApps = myBranchAppsQuery.data ?? [];

  return (
    <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Sparkles size={22} className="text-emerald-600" aria-hidden="true" />
            <span>Gói SaaS & Mở bán Cụm sân</span>
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Quản lý thời hạn thuê bao B2B, điều kiện công khai cụm sân và mở
            thêm chi nhánh mới.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setBranchModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold cursor-pointer"
        >
          <Building2 size={16} aria-hidden="true" />
          <span>Yêu cầu mở thêm chi nhánh</span>
        </button>
      </div>

      {!targetCenterId ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
          Vui lòng chọn một chi nhánh ở thanh trên để xem trạng thái gói SaaS.
        </div>
      ) : centerSubQuery.isLoading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-500">
          Đang tải thông tin thuê bao...
        </div>
      ) : (
        <>
          {(sub?.status === "PAST_DUE" || sub?.status === "SUSPENDED") && (
            <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 flex items-start gap-3 text-rose-900">
              <ShieldAlert size={20} className="shrink-0 mt-0.5 text-rose-600" />
              <div className="text-sm">
                <div className="font-bold">
                  {sub.status === "SUSPENDED"
                    ? "Cụm sân đã bị tạm ẩn khỏi trang đặt sân do hết hạn gói SaaS"
                    : "Gói SaaS đã hết hạn — đang trong thời gian ân hạn"}
                </div>
                <p className="mt-1 text-rose-800">
                  Vui lòng thanh toán gia hạn bên dưới qua PayOS. Hệ thống sẽ
                  tự động khôi phục hiển thị cụm sân ngay sau khi webhook xác
                  nhận thanh toán.
                </p>
              </div>
            </div>
          )}

          {/* Status & Publish Readiness */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-slate-900">
                  Trạng thái gói: {detail?.center.name}
                </h2>
                {sub && (
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-semibold border ${SUB_STATUS_BADGE[sub.status]}`}
                  >
                    {SUB_STATUS_LABEL[sub.status]}
                  </span>
                )}
              </div>
              {sub ? (
                <div className="mt-4 space-y-1.5 text-sm text-slate-700">
                  <div>
                    Gói hiện tại: <strong>{sub.plan.name}</strong>
                  </div>
                  <div>Ngày hết hạn: {formatDate(sub.endsAt)}</div>
                  <div>Hạn chót ân hạn: {formatDate(sub.graceEndsAt)}</div>
                </div>
              ) : (
                <p className="mt-3 text-sm text-slate-500">
                  Cơ sở chưa gắn thuê bao SaaS — bạn có thể chọn gói trả phí để
                  bắt đầu.
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <h2 className="font-bold text-slate-900">
                    Điều kiện mở bán công khai
                  </h2>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                      detail?.center.isActive
                        ? "bg-emerald-50 text-emerald-700"
                        : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {detail?.center.isActive ? "Đang mở bán" : "Bản nháp / Ẩn"}
                  </span>
                </div>

                {readiness?.ok ? (
                  <div className="mt-3 flex items-center gap-2 text-sm text-emerald-700">
                    <CheckCircle2 size={16} />
                    <span>Đã đủ điều kiện cấu hình thanh toán & gói SaaS.</span>
                  </div>
                ) : (
                  <ul className="mt-3 space-y-1 text-xs text-amber-800">
                    {(readiness?.reasons ?? []).map((reason) => (
                      <li key={reason} className="flex items-start gap-1.5">
                        <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                        <span>{reason}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {!detail?.center.isActive && (
                <button
                  type="button"
                  disabled={!readiness?.ok || publishMutation.isPending}
                  onClick={() => publishMutation.mutate(targetCenterId)}
                  className="mt-4 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
                >
                  <Rocket size={15} />
                  <span>Mở bán lên hệ thống</span>
                </button>
              )}
            </div>
          </div>

          {/* Renewal plans */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
            <h2 className="font-bold text-slate-900 mb-4">
              Gia hạn / Nâng cấp gói qua PayOS nền tảng
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {plans
                .filter((p) => p.priceVnd > 0)
                .map((plan) => (
                  <div
                    key={plan.id}
                    className="rounded-2xl border border-slate-200 p-4 flex flex-col justify-between"
                  >
                    <div>
                      <h3 className="font-bold text-slate-900">{plan.name}</h3>
                      <div className="text-xl font-bold text-emerald-700 mt-1">
                        {formatVnd(plan.priceVnd)}
                      </div>
                      <div className="text-xs text-slate-500">
                        Cộng thêm {plan.durationDays} ngày sử dụng
                      </div>
                      {plan.description && (
                        <p className="text-xs text-slate-600 mt-2">
                          {plan.description}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={checkoutMutation.isPending}
                      onClick={() =>
                        checkoutMutation.mutate({
                          centerId: targetCenterId,
                          planId: plan.id,
                        })
                      }
                      className="mt-4 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      <CreditCard size={14} />
                      <span>Gia hạn qua PayOS</span>
                    </button>
                  </div>
                ))}
            </div>
          </div>

          {/* Invoices */}
          {invoices.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <h2 className="font-bold text-slate-900 mb-3">
                Lịch sử hóa đơn gói SaaS
              </h2>
              <div className="space-y-2 text-sm">
                {invoices.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-4 py-2.5"
                  >
                    <div>
                      <span className="font-semibold">
                        #{inv.providerOrderCode}
                      </span>{" "}
                      · {formatVnd(inv.amount)} · {inv.status}
                    </div>
                    <div className="flex items-center gap-3 text-xs text-slate-500">
                      <span>{formatDate(inv.createdAt)}</span>
                      {inv.status === "PENDING" && inv.checkoutUrl && (
                        <a
                          href={inv.checkoutUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-700 font-semibold hover:underline"
                        >
                          <span>Thanh toán ngay</span>
                          <ExternalLink size={12} />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* My Branch Requests */}
          {branchApps.length > 0 && (
            <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
              <h2 className="font-bold text-slate-900 mb-3">
                Yêu cầu mở thêm chi nhánh đã gửi
              </h2>
              <div className="space-y-2 text-sm">
                {branchApps.map((req) => (
                  <div
                    key={req.id}
                    className="flex items-center justify-between rounded-xl border border-slate-100 px-4 py-2.5"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">
                        {req.centerName} ({req.totalCourts} sân)
                      </div>
                      <div className="text-xs text-slate-500">{req.address}</div>
                    </div>
                    <span className="text-xs font-semibold text-slate-700">
                      {req.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* Branch Request Modal */}
      {branchModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleBranchSubmit}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-lg text-slate-900">
                Yêu cầu mở thêm chi nhánh mới
              </h2>
              <button
                type="button"
                onClick={() => setBranchModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <input
              required
              placeholder="Tên chi nhánh mới *"
              value={branchName}
              onChange={(e) => setBranchName(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <input
              required
              placeholder="Địa chỉ chi nhánh *"
              value={branchAddress}
              onChange={(e) => setBranchAddress(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                required
                placeholder="SĐT chi nhánh *"
                value={branchPhone}
                onChange={(e) => setBranchPhone(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <input
                type="number"
                min={1}
                max={50}
                required
                placeholder="Số sân"
                value={branchCourts}
                onChange={(e) => setBranchCourts(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <textarea
              rows={2}
              placeholder="Ghi chú gửi Super Admin..."
              value={branchNotes}
              onChange={(e) => setBranchNotes(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBranchModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-sm cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={branchMutation.isPending}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
              >
                Gửi yêu cầu
              </button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}
