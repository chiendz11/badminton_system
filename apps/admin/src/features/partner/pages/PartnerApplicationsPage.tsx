import { useContext, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Search,
  X,
  XCircle,
} from "lucide-react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { ROLES } from "../../../shared/constants/roles.js";
import {
  approvePartnerApplication,
  listPartnerApplications,
  listSubscriptionPlans,
  rejectPartnerApplication,
  type ApprovePartnerResult,
  type PartnerApplicationItem,
  type PartnerApplicationStatus,
} from "../api/partnerSubscriptions";

const STATUS_BADGES: Record<PartnerApplicationStatus, string> = {
  PENDING_REVIEW: "bg-amber-50 text-amber-800 border-amber-200",
  APPROVED: "bg-emerald-50 text-emerald-700 border-emerald-200",
  REJECTED: "bg-rose-50 text-rose-700 border-rose-200",
};

const STATUS_LABELS: Record<PartnerApplicationStatus, string> = {
  PENDING_REVIEW: "Chờ duyệt",
  APPROVED: "Đã duyệt",
  REJECTED: "Từ chối",
};

export default function PartnerApplicationsPage() {
  const session = useContext(SessionContext) as {
    admin?: { userId: string; role: string } | null;
  } | null;
  const isSuperAdmin = session?.admin?.role === ROLES.SUPER_ADMIN;
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState<
    PartnerApplicationStatus | "ALL"
  >("PENDING_REVIEW");
  const [search, setSearch] = useState("");
  const [approveTarget, setApproveTarget] =
    useState<PartnerApplicationItem | null>(null);
  const [rejectTarget, setRejectTarget] =
    useState<PartnerApplicationItem | null>(null);

  const [planCode, setPlanCode] = useState("");
  const [initialStatus, setInitialStatus] = useState<
    "TRIAL" | "PENDING_PAYMENT"
  >("TRIAL");
  const [trialDays, setTrialDays] = useState("14");
  const [approveNote, setApproveNote] = useState("");
  const [rejectNote, setRejectNote] = useState("");
  const [issuedResult, setIssuedResult] = useState<ApprovePartnerResult | null>(
    null,
  );
  const [copied, setCopied] = useState(false);

  const appsQuery = useQuery({
    queryKey: ["admin", "partner-applications", statusFilter, search],
    enabled: isSuperAdmin,
    queryFn: () =>
      listPartnerApplications({
        status: statusFilter === "ALL" ? undefined : statusFilter,
        search: search.trim() || undefined,
      }),
  });

  const plansQuery = useQuery({
    queryKey: ["admin", "subscription-plans", "active"],
    enabled: isSuperAdmin,
    queryFn: () => listSubscriptionPlans(false),
  });

  const approveMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: {
        planCode?: string;
        initialStatus: "TRIAL" | "PENDING_PAYMENT";
        trialDays?: number;
        reviewNote?: string;
      };
    }) => approvePartnerApplication(id, payload),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({
        queryKey: ["admin", "partner-applications"],
      });
      void queryClient.invalidateQueries({
        queryKey: ["admin", "subscriptions"],
      });
      setApproveTarget(null);
      setApproveNote("");
      setCopied(false);
      setIssuedResult(res);
      toast.success("Đã duyệt hồ sơ và khởi tạo cụm sân nháp.");
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message || "Không thể duyệt hồ sơ đối tác.",
      );
    },
  });

  const rejectMutation = useMutation({
    mutationFn: ({ id, note }: { id: string; note: string }) =>
      rejectPartnerApplication(id, note),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: ["admin", "partner-applications"],
      });
      setRejectTarget(null);
      setRejectNote("");
      toast.success("Đã từ chối hồ sơ đối tác.");
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message || "Không thể từ chối hồ sơ đối tác.",
      );
    },
  });

  if (!isSuperAdmin) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-10">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-800 text-sm">
          Chỉ Super Admin mới có quyền duyệt hồ sơ đăng ký đối tác.
        </div>
      </main>
    );
  }

  const items = appsQuery.data?.items ?? [];
  const plans = plansQuery.data ?? [];

  const openApproveModal = (app: PartnerApplicationItem) => {
    setApproveTarget(app);
    setPlanCode(app.requestedPlanCode || plans[0]?.code || "");
    setInitialStatus("TRIAL");
    setTrialDays("14");
    setApproveNote("");
  };

  return (
    <main className="mx-auto max-w-7xl px-4 sm:px-6 py-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Building2 size={22} className="text-emerald-600" aria-hidden="true" />
            <span>Hồ sơ Đăng ký Đối tác & Mở chi nhánh</span>
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Xác minh chủ sân, khởi tạo cụm sân nháp, gói dùng thử và cấp tài
            khoản quản trị.
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2 flex-wrap">
          {(["PENDING_REVIEW", "APPROVED", "REJECTED", "ALL"] as const).map(
            (st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3.5 py-1.5 rounded-xl text-sm font-medium border cursor-pointer transition-colors ${
                  statusFilter === st
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                }`}
              >
                {st === "ALL" ? "Tất cả" : STATUS_LABELS[st]}
              </button>
            ),
          )}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            size={15}
            className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên sân, email, SĐT..."
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-white text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        {appsQuery.isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Đang tải danh sách hồ sơ...
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Không có hồ sơ nào phù hợp bộ lọc.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">Loại</th>
                  <th className="px-4 py-3">Cụm sân & Địa chỉ</th>
                  <th className="px-4 py-3">Người đại diện</th>
                  <th className="px-4 py-3">Quy mô / Gói</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((app) => (
                  <tr key={app.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium bg-slate-100 text-slate-700">
                        {app.type === "ADD_BRANCH"
                          ? "Thêm chi nhánh"
                          : "Đối tác mới"}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">
                        {app.centerName}
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {app.address}
                      </div>
                      {app.notes && (
                        <div className="text-xs text-slate-600 mt-1 italic">
                          “{app.notes}”
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-800">
                        {app.applicantName}
                      </div>
                      <div className="text-xs text-slate-500">
                        {app.applicantEmail || "Quản lý hiện tại"} ·{" "}
                        {app.applicantPhone}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-medium text-slate-800">
                        {app.totalCourts} sân
                      </div>
                      <div className="text-xs text-slate-500">
                        {app.requestedPlanCode || "Chưa chọn gói"}
                      </div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${STATUS_BADGES[app.status]}`}
                      >
                        {STATUS_LABELS[app.status]}
                      </span>
                      {app.reviewNote && (
                        <div className="text-xs text-slate-500 mt-1 max-w-xs truncate">
                          {app.reviewNote}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {app.status === "PENDING_REVIEW" ? (
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openApproveModal(app)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer"
                          >
                            <CheckCircle2 size={14} aria-hidden="true" />
                            <span>Duyệt</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectTarget(app);
                              setRejectNote("");
                            }}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold cursor-pointer"
                          >
                            <XCircle size={14} aria-hidden="true" />
                            <span>Từ chối</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-400">
                          {app.createdCenterId
                            ? `Center ${app.createdCenterId.slice(0, 8)}`
                            : "Đã xử lý"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Approve Modal */}
      {approveTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white shadow-2xl border border-slate-200 p-6">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-slate-900">
                Duyệt hồ sơ: {approveTarget.centerName}
              </h2>
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-4 text-sm">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Gói dịch vụ SaaS
                </label>
                <select
                  value={planCode}
                  onChange={(e) => setPlanCode(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white"
                >
                  {plans.map((p) => (
                    <option key={p.id} value={p.code}>
                      {p.name} ({p.priceVnd.toLocaleString("vi-VN")} đ /{" "}
                      {p.durationDays} ngày)
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Trạng thái khởi tạo
                  </label>
                  <select
                    value={initialStatus}
                    onChange={(e) =>
                      setInitialStatus(
                        e.target.value as "TRIAL" | "PENDING_PAYMENT",
                      )
                    }
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white"
                  >
                    <option value="TRIAL">Dùng thử (TRIAL)</option>
                    <option value="PENDING_PAYMENT">
                      Chờ thanh toán (PENDING_PAYMENT)
                    </option>
                  </select>
                </div>

                {initialStatus === "TRIAL" && (
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      Số ngày dùng thử
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={90}
                      value={trialDays}
                      onChange={(e) => setTrialDays(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 px-3 py-2"
                    />
                  </div>
                )}
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Ghi chú duyệt hồ sơ (tùy chọn)
                </label>
                <textarea
                  rows={2}
                  value={approveNote}
                  onChange={(e) => setApproveNote(e.target.value)}
                  placeholder="Đã gọi xác minh số điện thoại chủ sân."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setApproveTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={approveMutation.isPending}
                onClick={() =>
                  approveMutation.mutate({
                    id: approveTarget.id,
                    payload: {
                      ...(planCode ? { planCode } : {}),
                      initialStatus,
                      ...(initialStatus === "TRIAL"
                        ? { trialDays: Number(trialDays) || 14 }
                        : {}),
                      ...(approveNote.trim()
                        ? { reviewNote: approveNote.trim() }
                        : {}),
                    },
                  })
                }
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {approveMutation.isPending
                  ? "Đang khởi tạo..."
                  : "Xác nhận duyệt & Tạo cụm sân nháp"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject Modal */}
      {rejectTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-slate-200 p-6">
            <h2 className="text-lg font-bold text-slate-900 mb-2">
              Từ chối hồ sơ: {rejectTarget.centerName}
            </h2>
            <p className="text-xs text-slate-500 mb-4">
              Vui lòng nhập lý do rõ ràng để lưu lịch sử kiểm duyệt.
            </p>
            <textarea
              rows={3}
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              placeholder="Ví dụ: Không liên hệ được qua số điện thoại đăng ký."
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-sm text-slate-700 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={
                  rejectMutation.isPending || rejectNote.trim().length < 3
                }
                onClick={() =>
                  rejectMutation.mutate({
                    id: rejectTarget.id,
                    note: rejectNote.trim(),
                  })
                }
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                Xác nhận từ chối
              </button>
            </div>
          </div>
        </div>
      )}

      {/* One-Time Temporary Credentials Modal */}
      {issuedResult && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border border-emerald-200 p-6">
            <div className="flex items-center gap-2 text-emerald-700 font-bold text-lg">
              <KeyRound size={20} aria-hidden="true" />
              <span>Đã kích hoạt hồ sơ đối tác</span>
            </div>
            <p className="text-sm text-slate-600 mt-2">
              Cụm sân <strong>{issuedResult.center.name}</strong> đang ở trạng
              thái nháp. Chủ sân cần cấu hình QR/PayOS và bấm{" "}
              <em>Mở bán lên hệ thống</em> trong mục Gói SaaS.
            </p>

            {issuedResult.credentials ? (
              <div className="mt-4 rounded-xl bg-slate-50 border border-slate-200 p-4 text-sm space-y-2">
                <div>
                  <span className="text-slate-500">Email đăng nhập: </span>
                  <strong className="font-mono">
                    {issuedResult.credentials.email}
                  </strong>
                </div>
                {issuedResult.credentials.temporaryPassword ? (
                  <>
                    <div>
                      <span className="text-slate-500">
                        Mật khẩu tạm (hiển thị 1 lần):{" "}
                      </span>
                      <code className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-mono font-bold">
                        {issuedResult.credentials.temporaryPassword}
                      </code>
                    </div>
                    <p className="text-xs text-amber-700">
                      Hệ thống sẽ bắt buộc đổi mật khẩu ở lần đăng nhập đầu
                      tiên.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        const text = `Email: ${issuedResult.credentials!.email}\nMật khẩu tạm: ${issuedResult.credentials!.temporaryPassword}`;
                        void navigator.clipboard?.writeText(text);
                        setCopied(true);
                        toast.success("Đã sao chép thông tin đăng nhập.");
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium cursor-pointer"
                    >
                      {copied ? <Check size={14} /> : <Copy size={14} />}
                      <span>
                        {copied ? "Đã sao chép" : "Sao chép tài khoản & mật khẩu"}
                      </span>
                    </button>
                  </>
                ) : (
                  <p className="text-xs text-slate-600">
                    Tài khoản <code>center_manager</code> đã tồn tại và đã được
                    gắn quyền quản lý cụm sân mới.
                  </p>
                )}
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-600">
                Chi nhánh mới đã được gắn vào tài khoản quản lý hiện tại.
              </p>
            )}

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setIssuedResult(null)}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
