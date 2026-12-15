import { useContext, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import { ShieldAlert, X } from "lucide-react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { ROLES } from "../../../shared/constants/roles.js";
import {
  listDisputes,
  resolveDispute,
  type DisputeActionTaken,
  type DisputeItem,
  type DisputeStatus,
} from "../api/b2bAndDisputes";

const STATUS_LABELS: Record<DisputeStatus, string> = {
  OPEN: "Mới tiếp nhận",
  UNDER_REVIEW: "Đang xác minh",
  RESOLVED: "Đã xử lý",
  REJECTED: "Bác bỏ",
};

export default function DisputesPage() {
  const session = useContext(SessionContext) as {
    admin?: { role: string } | null;
  } | null;
  const isSuperAdmin = session?.admin?.role === ROLES.SUPER_ADMIN;
  const queryClient = useQueryClient();

  const [statusFilter, setStatusFilter] = useState<DisputeStatus | "ALL">("OPEN");
  const [target, setTarget] = useState<DisputeItem | null>(null);
  const [nextStatus, setNextStatus] = useState<
    "UNDER_REVIEW" | "RESOLVED" | "REJECTED"
  >("RESOLVED");
  const [actionTaken, setActionTaken] = useState<DisputeActionTaken>("NONE");
  const [resolutionNote, setResolutionNote] = useState("");

  const disputesQuery = useQuery({
    queryKey: ["admin", "disputes", statusFilter],
    enabled: isSuperAdmin,
    queryFn: () =>
      listDisputes(statusFilter === "ALL" ? undefined : statusFilter),
  });

  const resolveMutation = useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: Parameters<typeof resolveDispute>[1];
    }) => resolveDispute(id, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "disputes"] });
      setTarget(null);
      setResolutionNote("");
      toast.success("Đã cập nhật kết quả xử lý khiếu nại.");
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message || "Không thể xử lý khiếu nại.",
      );
    },
  });

  if (!isSuperAdmin) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-10">
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-800 text-sm">
          Chỉ Super Admin mới có quyền phân xử khiếu nại toàn sàn.
        </div>
      </main>
    );
  }

  const items = disputesQuery.data?.items ?? [];

  return (
    <main className="mx-auto max-w-7xl px-4 sm:px-6 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <ShieldAlert size={22} className="text-rose-600" aria-hidden="true" />
          <span>Xử lý Khiếu nại & Chế tài</span>
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Giải quyết tranh chấp VietQR không duyệt, trùng lịch, hoặc gian lận
          pass sân.
        </p>
      </div>

      <div className="flex items-center gap-2 mb-5 flex-wrap">
        {(["OPEN", "UNDER_REVIEW", "RESOLVED", "REJECTED", "ALL"] as const).map(
          (st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3.5 py-1.5 rounded-xl text-sm font-medium border cursor-pointer ${
                statusFilter === st
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-white text-slate-700 border-slate-200"
              }`}
            >
              {st === "ALL" ? "Tất cả" : STATUS_LABELS[st]}
            </button>
          ),
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white overflow-x-auto">
        {disputesQuery.isLoading ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Đang tải danh sách khiếu nại...
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Không có khiếu nại nào phù hợp bộ lọc.
          </div>
        ) : (
          <table className="w-full text-sm text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Loại sự cố</th>
                <th className="px-4 py-3">Người báo cáo & Cụm sân</th>
                <th className="px-4 py-3">Mô tả chi tiết</th>
                <th className="px-4 py-3">Trạng thái / Chế tài</th>
                <th className="px-4 py-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((d) => (
                <tr key={d.id}>
                  <td className="px-4 py-3 font-semibold text-xs text-rose-700">
                    {d.category}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-900">
                      {d.reporterName}
                    </div>
                    <div className="text-xs text-slate-500">
                      {d.center?.name || "Không gắn cụm sân"}
                    </div>
                  </td>
                  <td className="px-4 py-3 max-w-md">
                    <p className="text-slate-700">{d.description}</p>
                    {d.resolutionNote && (
                      <p className="text-xs text-emerald-700 mt-1">
                        Kết luận: {d.resolutionNote}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <div className="font-semibold">
                      {STATUS_LABELS[d.status]}
                    </div>
                    <div className="text-slate-500">{d.actionTaken}</div>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => {
                        setTarget(d);
                        setNextStatus("RESOLVED");
                        setActionTaken("NONE");
                        setResolutionNote(d.resolutionNote || "");
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                    >
                      Xử lý
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {target && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-lg text-slate-900">
                Xử lý khiếu nại #{target.id.slice(0, 8)}
              </h2>
              <button
                type="button"
                onClick={() => setTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Trạng thái kết luận
                </label>
                <select
                  value={nextStatus}
                  onChange={(e) =>
                    setNextStatus(
                      e.target.value as "UNDER_REVIEW" | "RESOLVED" | "REJECTED",
                    )
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white"
                >
                  <option value="UNDER_REVIEW">Đang xác minh</option>
                  <option value="RESOLVED">Đã xử lý</option>
                  <option value="REJECTED">Bác bỏ khiếu nại</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  Chế tài áp dụng
                </label>
                <select
                  value={actionTaken}
                  onChange={(e) =>
                    setActionTaken(e.target.value as DisputeActionTaken)
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 bg-white"
                >
                  <option value="NONE">Không chế tài</option>
                  <option value="WARN_CENTER">Cảnh cáo cụm sân</option>
                  <option value="SUSPEND_CENTER">
                    Tạm ẩn cụm sân vi phạm
                  </option>
                  <option value="WARN_USER">Cảnh cáo người chơi</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Kết luận xử lý *
              </label>
              <textarea
                rows={3}
                value={resolutionNote}
                onChange={(e) => setResolutionNote(e.target.value)}
                placeholder="Ghi rõ kết quả đối chiếu biên lai và hướng xử lý..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setTarget(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-sm cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={
                  resolveMutation.isPending || resolutionNote.trim().length < 3
                }
                onClick={() =>
                  resolveMutation.mutate({
                    id: target.id,
                    payload: {
                      status: nextStatus,
                      actionTaken,
                      resolutionNote: resolutionNote.trim(),
                    },
                  })
                }
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                Xác nhận xử lý
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
