import { useContext, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  AlertTriangle,
  Award,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  MapPin,
  MessageSquare,
  Plus,
  QrCode,
  ShieldCheck,
  Users,
  X,
} from "lucide-react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { apiErrorMessage } from "../../../shared/api/errors.js";
import { getBookingHistory } from "../../booking/api/booking_service/rest/user.api.js";
import {
  cancelSocialParticipation,
  cancelSocialSession,
  checkInSocialParticipant,
  completeSocialSession,
  confirmSocialParticipantPayment,
  createPlayerSocialSession,
  getSocialSessionDetail,
  joinSocialSession,
  listSocialSessions,
  markSocialParticipantNoShow,
  openSocialSessionGroupChat,
  type SocialParticipantGender,
  type SocialSessionDetail,
  type SocialSessionItem,
  type SocialSessionPaymentMode,
} from "../api/socialSessions";

const SKILL_LABELS: Record<string, string> = {
  ALL: "Mọi trình độ",
  BEGINNER: "Mới chơi / Cơ bản",
  INTERMEDIATE: "Trung bình - Khá",
  ADVANCED: "Khá - Giỏi",
};

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  OPEN: { label: "Đang mở", cls: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  FULL: { label: "Đã đủ suất", cls: "bg-amber-50 text-amber-700 border-amber-200" },
  IN_PROGRESS: { label: "Đang diễn ra", cls: "bg-blue-50 text-blue-700 border-blue-200" },
  COMPLETED: { label: "Đã hoàn thành", cls: "bg-slate-100 text-slate-700 border-slate-200" },
  CANCELLED: { label: "Đã hủy", cls: "bg-rose-50 text-rose-700 border-rose-200" },
};

const formatVnd = (n: number) => `${Number(n || 0).toLocaleString("vi-VN")} đ`;

const formatRange = (startsAt: string, endsAt: string) => {
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  const dateStr = s.toLocaleDateString("vi-VN", {
    weekday: "short",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const startTime = s.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  const endTime = e.toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
  return `${dateStr} · ${startTime} - ${endTime}`;
};

interface EligibleBookingOption {
  bookingId: string;
  centerName?: string;
  startsAt?: string;
  status?: string;
  paymentStatus?: string;
}

export default function SocialSessionsPage() {
  const sessionCtx = useContext(SessionContext) as {
    user?: { userId: string; name: string } | null;
  } | null;
  const user = sessionCtx?.user ?? null;
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [tab, setTab] = useState<"all" | "joined" | "host">("all");
  const [area, setArea] = useState("");
  const [date, setDate] = useState("");
  const [skillLevel, setSkillLevel] = useState("ALL");
  const [onlyAvailable, setOnlyAvailable] = useState(false);

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [isCreateOpen, setIsCreateOpen] = useState(false);

  const [joinGender, setJoinGender] = useState<SocialParticipantGender>("MALE");
  const [joinSpots, setJoinSpots] = useState(1);
  const [joinPhone, setJoinPhone] = useState("");
  const [joinNote, setJoinNote] = useState("");

  const [createBookingId, setCreateBookingId] = useState("");
  const [createTitle, setCreateTitle] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  const [createSkill, setCreateSkill] = useState<"ALL" | "BEGINNER" | "INTERMEDIATE" | "ADVANCED">("ALL");
  const [createMaxPlayers, setCreateMaxPlayers] = useState(8);
  const [createFeeMale, setCreateFeeMale] = useState(80000);
  const [createFeeFemale, setCreateFeeFemale] = useState(60000);
  const [createPaymentMode, setCreatePaymentMode] = useState<SocialSessionPaymentMode>("PREPAID_QR");
  const [createBankCode, setCreateBankCode] = useState("");
  const [createAccountNo, setCreateAccountNo] = useState("");
  const [createAccountName, setCreateAccountName] = useState("");

  const sessionsQuery = useQuery({
    queryKey: ["social-sessions", tab, area, date, skillLevel, onlyAvailable, user?.userId],
    queryFn: () =>
      listSocialSessions({
        area: area.trim() || undefined,
        date: date || undefined,
        skillLevel: skillLevel !== "ALL" ? skillLevel : undefined,
        mine: tab === "all" ? undefined : tab,
        hasAvailableSpots: onlyAvailable ? "true" : undefined,
      }),
    enabled: tab === "all" || Boolean(user),
  });

  const detailQuery = useQuery({
    queryKey: ["social-session-detail", selectedSessionId],
    queryFn: () => getSocialSessionDetail(selectedSessionId!),
    enabled: Boolean(selectedSessionId),
  });

  const eligibleBookingsQuery = useQuery({
    queryKey: ["eligible-social-bookings", user?.userId],
    enabled: Boolean(user && isCreateOpen),
    queryFn: async (): Promise<EligibleBookingOption[]> => {
      const data = await getBookingHistory(user!.userId, {
        page: 1,
        limit: 30,
        status: "confirmed",
      });
      const list = (data?.bookingHistory ?? []) as EligibleBookingOption[];
      return list.filter(
        (b) =>
          b.paymentStatus === "PAID" &&
          (!b.startsAt || Date.parse(b.startsAt) > Date.now()),
      );
    },
  });

  const refreshAll = async (sessionId?: string) => {
    await queryClient.invalidateQueries({ queryKey: ["social-sessions"] });
    if (sessionId) {
      await queryClient.invalidateQueries({
        queryKey: ["social-session-detail", sessionId],
      });
    }
  };

  const joinMutation = useMutation({
    mutationFn: () =>
      joinSocialSession(selectedSessionId!, {
        gender: joinGender,
        spotsCount: joinSpots,
        phone: joinPhone.trim() || undefined,
        note: joinNote.trim() || undefined,
      }),
    onSuccess: async () => {
      toast.success("Đăng ký suất giao lưu thành công!");
      await refreshAll(selectedSessionId ?? undefined);
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Không thể đăng ký kèo")),
  });

  const cancelPartMutation = useMutation({
    mutationFn: () => cancelSocialParticipation(selectedSessionId!),
    onSuccess: async () => {
      toast.success("Đã hủy suất tham gia");
      await refreshAll(selectedSessionId ?? undefined);
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Không thể hủy suất tham gia")),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createPlayerSocialSession({
        bookingId: createBookingId,
        title: createTitle.trim(),
        description: createDescription.trim() || undefined,
        skillLevel: createSkill,
        maxPlayers: Number(createMaxPlayers),
        feeMale: Number(createFeeMale),
        feeFemale: Number(createFeeFemale),
        paymentMode: createPaymentMode,
        hostQrBankCode: createPaymentMode === "PREPAID_QR" ? createBankCode.trim() : undefined,
        hostQrAccountNumber: createPaymentMode === "PREPAID_QR" ? createAccountNo.trim() : undefined,
        hostQrAccountName: createPaymentMode === "PREPAID_QR" ? createAccountName.trim() : undefined,
      }),
    onSuccess: async (created) => {
      toast.success("Đã mở kèo giao lưu từ đơn đặt sân của bạn!");
      setIsCreateOpen(false);
      setCreateTitle("");
      setCreateDescription("");
      setSelectedSessionId(created.id);
      await refreshAll(created.id);
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Không tạo được kèo giao lưu")),
  });

  const hostActionMutation = useMutation({
    mutationFn: async (action: {
      type: "confirm_payment" | "check_in" | "no_show" | "complete" | "cancel";
      participantId?: string;
      markPaid?: boolean;
    }): Promise<SocialSessionDetail> => {
      const id = selectedSessionId!;
      if (action.type === "confirm_payment") {
        return confirmSocialParticipantPayment(id, action.participantId!);
      }
      if (action.type === "check_in") {
        return checkInSocialParticipant(id, action.participantId!, action.markPaid);
      }
      if (action.type === "no_show") {
        return markSocialParticipantNoShow(id, action.participantId!);
      }
      if (action.type === "complete") {
        return completeSocialSession(id);
      }
      return cancelSocialSession(id);
    },
    onSuccess: async () => {
      toast.success("Đã cập nhật trạng thái kèo");
      await refreshAll(selectedSessionId ?? undefined);
    },
    onError: (err) => toast.error(apiErrorMessage(err, "Thao tác thất bại")),
  });

  const openGroupChatMutation = useMutation({
    mutationFn: (sessionId: string) => openSocialSessionGroupChat(sessionId),
    onSuccess: (conv) => {
      navigate(`/messages/${conv.id}`);
    },
    onError: (err) =>
      toast.error(apiErrorMessage(err, "Không thể mở phòng chat nhóm")),
  });

  const sessions = sessionsQuery.data ?? [];
  const detail = detailQuery.data ?? null;

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
        <div>
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 mb-2">
            <Users size={14} /> Xé vé &amp; Giao lưu cầu lông
          </span>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900">
            Kèo giao lưu theo đầu người
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Ghép người chơi lẻ theo trình độ, minh bạch tiền vé Nam/Nữ, chat nhóm realtime và lịch sử uy tín.
          </p>
        </div>

        {user ? (
          <button
            type="button"
            onClick={() => setIsCreateOpen(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-sm cursor-pointer"
          >
            <Plus size={16} /> Mở kèo từ sân đã đặt
          </button>
        ) : (
          <button
            type="button"
            onClick={() => navigate("/centers", { state: { openLogin: true } })}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold cursor-pointer"
          >
            Đăng nhập để mở hoặc tham gia kèo
          </button>
        )}
      </div>

      {/* Tabs & Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 mb-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {[
            { id: "all" as const, label: "Tất cả kèo đang mở" },
            ...(user
              ? [
                  { id: "joined" as const, label: "Kèo tôi tham gia" },
                  { id: "host" as const, label: "Kèo tôi mở" },
                ]
              : []),
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`px-3.5 py-1.5 rounded-xl text-sm font-medium border transition-colors cursor-pointer ${
                tab === item.id
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <input
            type="text"
            placeholder="Tìm theo khu vực / tên sân..."
            value={area}
            onChange={(e) => setArea(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            aria-label="Lọc theo ngày"
            className="px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          />
          <select
            value={skillLevel}
            onChange={(e) => setSkillLevel(e.target.value)}
            aria-label="Lọc theo trình độ"
            className="px-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
          >
            {Object.entries(SKILL_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyAvailable}
              onChange={(e) => setOnlyAvailable(e.target.checked)}
              className="rounded text-emerald-600"
            />
            <span>Chỉ hiện kèo còn suất trống</span>
          </label>
        </div>
      </div>

      {/* Session List */}
      {sessionsQuery.isLoading ? (
        <div className="py-12 text-center text-slate-500 text-sm">
          Đang tải danh sách kèo giao lưu...
        </div>
      ) : sessions.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center">
          <p className="text-slate-700 font-medium">Chưa có kèo giao lưu phù hợp bộ lọc</p>
          <p className="text-slate-500 text-sm mt-1">
            Bạn có thể thử bỏ bớt bộ lọc hoặc tự mở kèo từ một đơn đặt sân đã thanh toán.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {sessions.map((s: SocialSessionItem) => {
            const st = STATUS_BADGE[s.status] ?? STATUS_BADGE.OPEN;
            return (
              <article
                key={s.id}
                className="bg-white rounded-2xl border border-slate-200 p-5 shadow-xs hover:border-emerald-300 transition-colors flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${
                          s.hostType === "CENTER"
                            ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                            : "bg-teal-50 text-teal-700 border-teal-200"
                        }`}
                      >
                        {s.hostType === "CENTER" ? (
                          <Building2 size={12} />
                        ) : (
                          <Award size={12} />
                        )}
                        {s.hostType === "CENTER" ? "Cụm sân mở" : "Trưởng nhóm CLB"}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold border ${st.cls}`}>
                        {st.label}
                      </span>
                    </div>
                    <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-100 text-slate-700">
                      {SKILL_LABELS[s.skillLevel] ?? s.skillLevel}
                    </span>
                  </div>

                  <h2 className="text-lg font-bold text-slate-900 mb-1">{s.title}</h2>
                  <p className="text-xs text-slate-500 mb-3">
                    Host: <strong className="text-slate-700">{s.hostDisplayName}</strong>
                    {" · "}
                    Uy tín: {s.hostReputation.hostedCompletedCount} kèo hoàn thành
                  </p>

                  <div className="space-y-1.5 text-sm text-slate-700">
                    <div className="flex items-center gap-2">
                      <MapPin size={15} className="text-emerald-600 shrink-0" />
                      <span>
                        {s.centerName} ({s.courtNames.join(", ")})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <CalendarClock size={15} className="text-emerald-600 shrink-0" />
                      <span>{formatRange(s.startsAt, s.endsAt)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Users size={15} className="text-emerald-600 shrink-0" />
                      <span>
                        Đã nhận{" "}
                        <strong>
                          {s.reservedSpots}/{s.maxPlayers}
                        </strong>{" "}
                        suất (còn {s.availableSpots})
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-600">
                    <div>
                      Nam: <strong className="text-slate-900">{formatVnd(s.feeMale)}</strong> · Nữ:{" "}
                      <strong className="text-slate-900">{formatVnd(s.feeFemale)}</strong>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {s.paymentMode === "PREPAID_QR"
                        ? "Chuyển khoản QR trước (giữ suất 15 phút)"
                        : "Đóng tiền mặt/QR tại sân"}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedSessionId(s.id)}
                    className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold cursor-pointer"
                  >
                    {s.myParticipant ? "Xem kèo đã tham gia" : "Xem chi tiết & Tham gia"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create Player Session Modal */}
      {isCreateOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-bold text-slate-900">
                Mở kèo giao lưu từ đơn đặt sân
              </h2>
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
                <label className="block font-medium text-slate-700 mb-1">
                  Đơn đặt sân đã thanh toán (chống kèo ảo)
                </label>
                <select
                  value={createBookingId}
                  onChange={(e) => setCreateBookingId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                >
                  <option value="">-- Chọn đơn đặt sân của bạn --</option>
                  {(eligibleBookingsQuery.data ?? []).map((b) => (
                    <option key={b.bookingId} value={b.bookingId}>
                      {b.centerName || "Cụm sân"} ·{" "}
                      {b.startsAt
                        ? new Date(b.startsAt).toLocaleString("vi-VN")
                        : b.bookingId.slice(0, 8)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Tiêu đề kèo</label>
                <input
                  type="text"
                  value={createTitle}
                  onChange={(e) => setCreateTitle(e.target.value)}
                  placeholder="VD: Giao lưu tối thứ 5 sân Cầu Giấy (TB-Khá)"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Trình độ</label>
                  <select
                    value={createSkill}
                    onChange={(e) =>
                      setCreateSkill(
                        e.target.value as "ALL" | "BEGINNER" | "INTERMEDIATE" | "ADVANCED",
                      )
                    }
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  >
                    {Object.entries(SKILL_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tổng số suất</label>
                  <input
                    type="number"
                    min={2}
                    max={40}
                    value={createMaxPlayers}
                    onChange={(e) => setCreateMaxPlayers(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phí Nam (VNĐ)</label>
                  <input
                    type="number"
                    min={0}
                    value={createFeeMale}
                    onChange={(e) => setCreateFeeMale(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phí Nữ (VNĐ)</label>
                  <input
                    type="number"
                    min={0}
                    value={createFeeFemale}
                    onChange={(e) => setCreateFeeFemale(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Hình thức thu tiền</label>
                <select
                  value={createPaymentMode}
                  onChange={(e) =>
                    setCreatePaymentMode(e.target.value as SocialSessionPaymentMode)
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                >
                  <option value="PREPAID_QR">Chuyển khoản QR trước (giữ suất 15 phút)</option>
                  <option value="PAY_AT_COURT">Thu tiền tại sân</option>
                </select>
              </div>

              {createPaymentMode === "PREPAID_QR" && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <input
                    type="text"
                    placeholder="Mã NH (VD: VCB)"
                    value={createBankCode}
                    onChange={(e) => setCreateBankCode(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                  <input
                    type="text"
                    placeholder="Số tài khoản"
                    value={createAccountNo}
                    onChange={(e) => setCreateAccountNo(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                  <input
                    type="text"
                    placeholder="Tên chủ TK"
                    value={createAccountName}
                    onChange={(e) => setCreateAccountName(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">Ghi chú thêm</label>
                <textarea
                  rows={2}
                  value={createDescription}
                  onChange={(e) => setCreateDescription(e.target.value)}
                  placeholder="Loại cầu sử dụng, sân số mấy, yêu cầu trình độ..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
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
                  disabled={createMutation.isPending || !createBookingId || !createTitle.trim()}
                  onClick={() => createMutation.mutate()}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {createMutation.isPending ? "Đang tạo..." : "Đăng kèo giao lưu"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Session Detail Drawer / Modal */}
      {selectedSessionId && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
            {detailQuery.isLoading || !detail ? (
              <div className="py-10 text-center text-sm text-slate-500">
                Đang tải chi tiết kèo giao lưu...
              </div>
            ) : (
              <div className="space-y-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                        {detail.hostType === "CENTER" ? "Cụm sân mở" : "Trưởng nhóm CLB"}
                      </span>
                      <span className="text-xs font-semibold text-slate-600">
                        {SKILL_LABELS[detail.skillLevel] ?? detail.skillLevel}
                      </span>
                    </div>
                    <h2 className="text-xl font-bold text-slate-900">{detail.title}</h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {detail.centerName} · {detail.courtNames.join(", ")} ·{" "}
                      {formatRange(detail.startsAt, detail.endsAt)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedSessionId(null)}
                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                    aria-label="Đóng chi tiết"
                  >
                    <X size={18} />
                  </button>
                </div>

                {detail.description && (
                  <p className="text-sm text-slate-700 bg-slate-50 p-3 rounded-xl border border-slate-200">
                    {detail.description}
                  </p>
                )}

                {/* Chat Room Button */}
                {user && (detail.myParticipant || detail.canManage) && (
                  <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-indigo-50/70 border border-indigo-200">
                    <div className="text-xs text-indigo-900">
                      <strong className="block text-sm">Phòng chat nhóm của kèo</strong>
                      Trao đổi vị trí sân, trình độ hoặc nhượng lại suất nếu bận đột xuất.
                    </div>
                    <button
                      type="button"
                      disabled={openGroupChatMutation.isPending}
                      onClick={() => openGroupChatMutation.mutate(detail.id)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold cursor-pointer"
                    >
                      <MessageSquare size={14} /> Mở phòng chat nhóm
                    </button>
                  </div>
                )}

                {/* QR Info for active participant / host */}
                {detail.paymentQr && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold text-sm">
                      <QrCode size={16} /> Thông tin chuyển khoản QR giữ suất (15 phút)
                    </div>
                    <p>
                      Ngân hàng: <strong>{detail.paymentQr.bankCode || "—"}</strong> · STK:{" "}
                      <strong>{detail.paymentQr.accountNumber || "—"}</strong> · Chủ TK:{" "}
                      <strong>{detail.paymentQr.accountName || "—"}</strong>
                    </p>
                    {detail.myParticipant?.paymentExpiresAt &&
                      detail.myParticipant.status === "PENDING_PAYMENT" && (
                        <p className="flex items-center gap-1 text-rose-700 font-medium">
                          <Clock size={13} /> Hạn thanh toán đến{" "}
                          {new Date(detail.myParticipant.paymentExpiresAt).toLocaleTimeString(
                            "vi-VN",
                          )}
                        </p>
                      )}
                  </div>
                )}

                {/* Join Form if not joined and not host */}
                {user && !detail.myParticipant && !detail.canManage && detail.status === "OPEN" && (
                  <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/50 space-y-3">
                    <h3 className="text-sm font-bold text-slate-900">Đăng ký suất chơi</h3>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-sm">
                      <select
                        value={joinGender}
                        onChange={(e) => setJoinGender(e.target.value as SocialParticipantGender)}
                        aria-label="Giới tính"
                        className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                      >
                        <option value="MALE">Nam ({formatVnd(detail.feeMale)})</option>
                        <option value="FEMALE">Nữ ({formatVnd(detail.feeFemale)})</option>
                      </select>
                      <input
                        type="number"
                        min={1}
                        max={Math.min(4, Math.max(1, detail.availableSpots))}
                        value={joinSpots}
                        onChange={(e) => setJoinSpots(Number(e.target.value))}
                        aria-label="Số suất"
                        className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                      />
                      <input
                        type="text"
                        placeholder="SĐT liên hệ"
                        value={joinPhone}
                        onChange={(e) => setJoinPhone(e.target.value)}
                        className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                      />
                      <input
                        type="text"
                        placeholder="Ghi chú trình độ"
                        value={joinNote}
                        onChange={(e) => setJoinNote(e.target.value)}
                        className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-slate-600">
                        Tạm tính:{" "}
                        <strong className="text-slate-900">
                          {formatVnd(
                            (joinGender === "FEMALE" ? detail.feeFemale : detail.feeMale) *
                              joinSpots,
                          )}
                        </strong>
                      </span>
                      <button
                        type="button"
                        disabled={joinMutation.isPending}
                        onClick={() => joinMutation.mutate()}
                        className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold cursor-pointer"
                      >
                        {joinMutation.isPending ? "Đang giữ suất..." : "Xác nhận tham gia"}
                      </button>
                    </div>
                  </div>
                )}

                {/* Self Cancel */}
                {detail.myParticipant &&
                  detail.myParticipant.status !== "CHECKED_IN" &&
                  detail.myParticipant.status !== "NO_SHOW" && (
                    <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                      <span>
                        Suất của bạn: <strong>{detail.myParticipant.spotsCount}</strong> suất ·{" "}
                        <strong>{formatVnd(detail.myParticipant.totalFee)}</strong> ·{" "}
                        {detail.myParticipant.paymentStatus === "PAID"
                          ? "Đã thanh toán"
                          : "Chưa thanh toán"}
                      </span>
                      <button
                        type="button"
                        disabled={cancelPartMutation.isPending}
                        onClick={() => cancelPartMutation.mutate()}
                        className="px-3 py-1.5 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 font-medium cursor-pointer"
                      >
                        Hủy suất
                      </button>
                    </div>
                  )}

                {/* Participants & Reputation */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="text-sm font-bold text-slate-900">
                      Danh sách người chơi ({detail.reservedSpots}/{detail.maxPlayers} suất)
                    </h3>
                    {detail.canManage && detail.status !== "COMPLETED" && detail.status !== "CANCELLED" && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => hostActionMutation.mutate({ type: "complete" })}
                          className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-xs font-semibold cursor-pointer"
                        >
                          Hoàn thành kèo
                        </button>
                        <button
                          type="button"
                          onClick={() => hostActionMutation.mutate({ type: "cancel" })}
                          className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 text-xs font-semibold cursor-pointer"
                        >
                          Hủy kèo
                        </button>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    {detail.participants.map((p) => (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-slate-200 text-xs"
                      >
                        <div>
                          <div className="font-semibold text-slate-900 flex items-center gap-2">
                            <span>{p.displayName}</span>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700">
                              {p.gender === "FEMALE" ? "Nữ" : "Nam"} · {p.spotsCount} suất
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-medium ${
                                p.paymentStatus === "PAID"
                                  ? "bg-emerald-50 text-emerald-700"
                                  : "bg-amber-50 text-amber-700"
                              }`}
                            >
                              {p.paymentStatus === "PAID" ? "Đã thu" : "Chưa thu"} ({formatVnd(p.totalFee)})
                            </span>
                          </div>
                          <div className="text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <ShieldCheck size={12} /> {p.reputation.completedCount} kèo hoàn thành
                            </span>
                            {p.reputation.noShowCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-rose-700 font-semibold">
                                <AlertTriangle size={12} /> {p.reputation.noShowCount} lần bùng kèo
                              </span>
                            )}
                            {p.reputation.lateCancelCount > 0 && (
                              <span className="text-amber-700">
                                {p.reputation.lateCancelCount} hủy sát giờ
                              </span>
                            )}
                            <span>· Trạng thái: {p.status}</span>
                          </div>
                        </div>

                        {detail.canManage && p.status !== "CANCELLED" && (
                          <div className="flex items-center gap-1.5">
                            {p.paymentStatus === "UNPAID" && (
                              <button
                                type="button"
                                onClick={() =>
                                  hostActionMutation.mutate({
                                    type: "confirm_payment",
                                    participantId: p.id,
                                  })
                                }
                                className="px-2 py-1 rounded-lg bg-amber-100 text-amber-900 font-medium cursor-pointer"
                              >
                                Xác nhận đã CK
                              </button>
                            )}
                            {p.status !== "CHECKED_IN" && p.status !== "NO_SHOW" && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    hostActionMutation.mutate({
                                      type: "check_in",
                                      participantId: p.id,
                                      markPaid: p.paymentStatus === "UNPAID",
                                    })
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-600 text-white font-medium cursor-pointer"
                                >
                                  <CheckCircle2 size={12} /> Check-in
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    hostActionMutation.mutate({
                                      type: "no_show",
                                      participantId: p.id,
                                    })
                                  }
                                  className="px-2 py-1 rounded-lg border border-rose-200 text-rose-700 font-medium cursor-pointer"
                                >
                                  Bùng kèo
                                </button>
                              </>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
