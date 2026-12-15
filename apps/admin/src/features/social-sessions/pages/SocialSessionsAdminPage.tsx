import { useContext, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Plus,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { ROLES } from "../../../shared/constants/roles.js";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { ALL_BRANCHES, useBranch } from "../../../shared/branch/BranchContext";
import {
  cancelAdminSocialSession,
  checkInParticipant,
  completeAdminSocialSession,
  confirmParticipantPayment,
  createCenterSocialSession,
  fetchCenterCourtsForSocial,
  getAdminSocialSessionDetail,
  listCenterSocialSessions,
  markParticipantNoShow,
  type AdminSocialSessionItem,
  type SocialSessionPaymentMode,
} from "../api/socialSessions";

const formatVnd = (n: number) => `${Number(n || 0).toLocaleString("vi-VN")} đ`;

const todayStr = () => new Date().toISOString().slice(0, 10);

function extractErrorMessage(err: unknown, fallback: string): string {
  const anyErr = err as { response?: { data?: { message?: unknown } }; message?: unknown } | null;
  const msg = anyErr?.response?.data?.message ?? anyErr?.message;
  return typeof msg === "string" && msg.trim() ? msg : fallback;
}

export default function SocialSessionsAdminPage() {
  const sessionCtx = useContext(SessionContext) as {
    admin?: { userId: string; role: string; staffCenterId?: string | null } | null;
  } | null;
  const admin = sessionCtx?.admin ?? null;
  const branchCtx = useBranch();
  const queryClient = useQueryClient();

  const isStaff = admin?.role === ROLES.STAFF;
  const centerId =
    branchCtx &&
    branchCtx.selectedBranchId &&
    branchCtx.selectedBranchId !== ALL_BRANCHES
      ? branchCtx.selectedBranchId
      : branchCtx?.branches?.[0]?.centerId || admin?.staffCenterId || "";

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const [title, setTitle] = useState("");
  const [date, setDate] = useState(todayStr());
  const [startHour, setStartHour] = useState(19);
  const [endHour, setEndHour] = useState(21);
  const [selectedCourtIds, setSelectedCourtIds] = useState<string[]>([]);
  const [skillLevel, setSkillLevel] = useState<"ALL" | "BEGINNER" | "INTERMEDIATE" | "ADVANCED">("ALL");
  const [maxPlayers, setMaxPlayers] = useState(8);
  const [feeMale, setFeeMale] = useState(70000);
  const [feeFemale, setFeeFemale] = useState(50000);
  const [paymentMode, setPaymentMode] = useState<SocialSessionPaymentMode>("PAY_AT_COURT");

  const sessionsQuery = useQuery({
    queryKey: ["admin", "social-sessions", centerId],
    enabled: Boolean(centerId),
    queryFn: () => listCenterSocialSessions(centerId),
  });

  const detailQuery = useQuery({
    queryKey: ["admin", "social-session-detail", selectedSessionId],
    enabled: Boolean(selectedSessionId),
    queryFn: () => getAdminSocialSessionDetail(selectedSessionId!),
  });

  const courtsQuery = useQuery({
    queryKey: ["admin", "social-session-courts", centerId],
    enabled: Boolean(centerId && isCreateOpen),
    queryFn: () => fetchCenterCourtsForSocial(centerId),
  });

  const refreshAll = async (sid?: string) => {
    await queryClient.invalidateQueries({ queryKey: ["admin", "social-sessions"] });
    if (sid) {
      await queryClient.invalidateQueries({
        queryKey: ["admin", "social-session-detail", sid],
      });
    }
  };

  const createMutation = useMutation({
    mutationFn: () =>
      createCenterSocialSession({
        centerId,
        courtIds: selectedCourtIds,
        date,
        startMinute: Number(startHour) * 60,
        endMinute: Number(endHour) * 60,
        title: title.trim(),
        skillLevel,
        maxPlayers: Number(maxPlayers),
        feeMale: Number(feeMale),
        feeFemale: Number(feeFemale),
        paymentMode,
      }),
    onSuccess: async (created) => {
      toast.success("Đã tạo kèo xé vé & khóa sân thành công!");
      setIsCreateOpen(false);
      setTitle("");
      setSelectedCourtIds([]);
      setSelectedSessionId(created.id);
      await refreshAll(created.id);
    },
    onError: (err) => toast.error(extractErrorMessage(err, "Không thể tạo kèo xé vé")),
  });

  const participantMutation = useMutation({
    mutationFn: async (action: {
      type: "confirm_payment" | "check_in" | "no_show" | "complete" | "cancel";
      participantId?: string;
      markPaid?: boolean;
    }) => {
      const sid = selectedSessionId!;
      if (action.type === "confirm_payment") {
        return confirmParticipantPayment(sid, action.participantId!);
      }
      if (action.type === "check_in") {
        return checkInParticipant(sid, action.participantId!, Boolean(action.markPaid));
      }
      if (action.type === "no_show") {
        return markParticipantNoShow(sid, action.participantId!);
      }
      if (action.type === "complete") {
        return completeAdminSocialSession(sid);
      }
      return cancelAdminSocialSession(sid);
    },
    onSuccess: async () => {
      toast.success("Đã cập nhật danh sách xé vé");
      await refreshAll(selectedSessionId ?? undefined);
    },
    onError: (err) => toast.error(extractErrorMessage(err, "Cập nhật thất bại")),
  });

  const toggleCourt = (id: string) => {
    setSelectedCourtIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const sessions = sessionsQuery.data ?? [];
  const detail = detailQuery.data ?? null;

  return (
    <main className="mx-auto max-w-6xl px-4 sm:px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 mb-2">
            <Users size={13} /> Flow 12 · Xé vé / Giao lưu theo đầu người
          </span>
          <h1 className="text-2xl font-bold text-slate-900">
            Quản lý Kèo Xé Vé tại Cụm Sân
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Chủ sân mở kèo lấp giờ trống (tự khóa CourtBlock); lễ tân xác nhận chuyển khoản, check-in và đánh dấu bùng kèo.
          </p>
        </div>

        {!isStaff && centerId && (
          <button
            type="button"
            onClick={() => setIsCreateOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-sm cursor-pointer"
          >
            <Plus size={16} /> Mở kèo xé vé mới
          </button>
        )}
      </div>

      {!centerId ? (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-sm text-amber-900">
          Vui lòng chọn một chi nhánh ở thanh trên cùng để xem hoặc mở kèo xé vé.
        </div>
      ) : sessionsQuery.isLoading ? (
        <div className="py-10 text-center text-sm text-slate-500">
          Đang tải danh sách kèo xé vé...
        </div>
      ) : sessions.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center">
          <p className="text-slate-700 font-medium">Chưa có kèo xé vé nào tại cụm sân này</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {sessions.map((s: AdminSocialSessionItem) => (
            <div
              key={s.id}
              className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs flex flex-col justify-between gap-3"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                    {s.hostType === "CENTER" ? "Cụm sân tổ chức" : "Khách mở trên sân"}
                  </span>
                  <span className="text-xs font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                    {s.status}
                  </span>
                </div>
                <h2 className="text-lg font-bold text-slate-900">{s.title}</h2>
                <p className="text-xs text-slate-600 mt-1 flex items-center gap-1.5">
                  <CalendarClock size={14} className="text-emerald-600" />
                  {new Date(s.startsAt).toLocaleString("vi-VN")} · {s.courtNames.join(", ")}
                </p>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
                <span className="text-slate-600">
                  Suất: <strong>{s.reservedSpots}/{s.maxPlayers}</strong> · Nam {formatVnd(s.feeMale)} / Nữ {formatVnd(s.feeFemale)}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedSessionId(s.id)}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-semibold cursor-pointer"
                >
                  Check-in &amp; Thu tiền
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Modal */}
      {isCreateOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Mở kèo xé vé lấp sân trống</h2>
              <button
                type="button"
                onClick={() => setIsCreateOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="Đóng"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3 text-sm">
              <div>
                <label className="block font-medium text-slate-700 mb-1">Tiêu đề kèo</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="VD: Kèo xé vé tối T6 - Sân 1 & 2"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Ngày</label>
                  <input
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Từ giờ</label>
                  <input
                    type="number"
                    min={5}
                    max={23}
                    value={startHour}
                    onChange={(e) => setStartHour(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Đến giờ</label>
                  <input
                    type="number"
                    min={6}
                    max={24}
                    value={endHour}
                    onChange={(e) => setEndHour(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Chọn sân khóa cho kèo</label>
                <div className="flex flex-wrap gap-2">
                  {(courtsQuery.data ?? []).map((court) => {
                    const active = selectedCourtIds.includes(court.courtId);
                    return (
                      <button
                        key={court.courtId}
                        type="button"
                        onClick={() => toggleCourt(court.courtId)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                          active
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-slate-50 text-slate-700 border-slate-200"
                        }`}
                      >
                        {court.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Số suất</label>
                  <input
                    type="number"
                    min={2}
                    max={40}
                    value={maxPlayers}
                    onChange={(e) => setMaxPlayers(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phí Nam</label>
                  <input
                    type="number"
                    min={0}
                    value={feeMale}
                    onChange={(e) => setFeeMale(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phí Nữ</label>
                  <input
                    type="number"
                    min={0}
                    value={feeFemale}
                    onChange={(e) => setFeeFemale(Number(e.target.value))}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Trình độ</label>
                  <select
                    value={skillLevel}
                    onChange={(e) =>
                      setSkillLevel(
                        e.target.value as "ALL" | "BEGINNER" | "INTERMEDIATE" | "ADVANCED",
                      )
                    }
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                  >
                    <option value="ALL">Mọi trình độ</option>
                    <option value="BEGINNER">Cơ bản</option>
                    <option value="INTERMEDIATE">Trung bình - Khá</option>
                    <option value="ADVANCED">Khá - Giỏi</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Thu tiền</label>
                  <select
                    value={paymentMode}
                    onChange={(e) =>
                      setPaymentMode(e.target.value as SocialSessionPaymentMode)
                    }
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                  >
                    <option value="PAY_AT_COURT">Thu tại quầy khi check-in</option>
                    <option value="PREPAID_QR">Chuyển khoản QR cụm sân</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={
                    createMutation.isPending || !title.trim() || selectedCourtIds.length === 0
                  }
                  onClick={() => createMutation.mutate()}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {createMutation.isPending ? "Đang tạo..." : "Mở kèo xé vé"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Detail / Operations Modal */}
      {selectedSessionId && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4">
            {detailQuery.isLoading || !detail ? (
              <div className="py-10 text-center text-sm text-slate-500">
                Đang tải danh sách thành viên...
              </div>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">{detail.title}</h2>
                    <p className="text-xs text-slate-600">
                      {detail.centerName} · {detail.courtNames.join(", ")} ·{" "}
                      {detail.reservedSpots}/{detail.maxPlayers} suất
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedSessionId(null)}
                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                    aria-label="Đóng"
                  >
                    <X size={18} />
                  </button>
                </div>

                {!isStaff &&
                  detail.canManage &&
                  detail.status !== "COMPLETED" &&
                  detail.status !== "CANCELLED" && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => participantMutation.mutate({ type: "complete" })}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                      >
                        Hoàn thành buổi chơi
                      </button>
                      <button
                        type="button"
                        onClick={() => participantMutation.mutate({ type: "cancel" })}
                        className="px-3 py-1.5 rounded-xl border border-rose-200 text-rose-700 text-xs font-semibold cursor-pointer"
                      >
                        Hủy kèo &amp; mở lại sân
                      </button>
                    </div>
                  )}

                <div className="space-y-2">
                  {detail.participants.length === 0 ? (
                    <p className="text-sm text-slate-500 py-4 text-center">
                      Chưa có người chơi nào đăng ký kèo này.
                    </p>
                  ) : (
                    detail.participants.map((p) => (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-900">
                            {p.displayName} ({p.gender === "FEMALE" ? "Nữ" : "Nam"} · {p.spotsCount} suất ·{" "}
                            {formatVnd(p.totalFee)})
                          </div>
                          <div className="text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <ShieldCheck size={12} /> {p.reputation.completedCount} kèo tốt
                            </span>
                            {p.reputation.noShowCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
                                <AlertTriangle size={12} /> {p.reputation.noShowCount} bùng kèo
                              </span>
                            )}
                            <span>
                              · {p.status} · {p.paymentStatus === "PAID" ? "Đã thu" : "Chưa thu"}
                            </span>
                          </div>
                        </div>

                        {detail.canManage && p.status !== "CANCELLED" && (
                          <div className="flex items-center gap-1.5">
                            {p.paymentStatus === "UNPAID" && (
                              <button
                                type="button"
                                onClick={() =>
                                  participantMutation.mutate({
                                    type: "confirm_payment",
                                    participantId: p.id,
                                  })
                                }
                                className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 font-medium cursor-pointer"
                              >
                                Duyệt CK
                              </button>
                            )}
                            {p.status !== "CHECKED_IN" && p.status !== "NO_SHOW" && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    participantMutation.mutate({
                                      type: "check_in",
                                      participantId: p.id,
                                      markPaid: p.paymentStatus === "UNPAID",
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-medium cursor-pointer"
                                >
                                  <CheckCircle2 size={12} /> Check-in
                                  {p.paymentStatus === "UNPAID" ? " & Thu tiền" : ""}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    participantMutation.mutate({
                                      type: "no_show",
                                      participantId: p.id,
                                    })
                                  }
                                  className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 font-medium cursor-pointer"
                                >
                                  Bùng kèo
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
