import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  BadgeCheck,
  Building2,
  CheckCircle2,
  CreditCard,
  ShieldCheck,
  Sparkles,
  Wallet,
} from "lucide-react";
import {
  fetchPublicSubscriptionPlans,
  submitPartnerApplication,
  type PublicSubscriptionPlan,
  type SubmittedPartnerApplication,
} from "../api/partner";

function formatVnd(amount: number): string {
  if (amount <= 0) return "Miễn phí";
  return `${amount.toLocaleString("vi-VN")} đ`;
}

function cycleLabel(cycle: PublicSubscriptionPlan["billingCycle"]): string {
  switch (cycle) {
    case "TRIAL":
      return "Dùng thử";
    case "MONTHLY":
      return "Theo tháng";
    case "QUARTERLY":
      return "Theo quý";
    case "YEARLY":
      return "Theo năm";
  }
}

export default function PartnerRegisterPage() {
  const plansQuery = useQuery({
    queryKey: ["public", "subscription-plans"],
    queryFn: fetchPublicSubscriptionPlans,
  });

  const plans = useMemo(() => plansQuery.data ?? [], [plansQuery.data]);

  const [applicantName, setApplicantName] = useState("");
  const [applicantEmail, setApplicantEmail] = useState("");
  const [applicantPhone, setApplicantPhone] = useState("");
  const [centerName, setCenterName] = useState("");
  const [address, setAddress] = useState("");
  const [totalCourts, setTotalCourts] = useState("6");
  const [requestedPlanCode, setRequestedPlanCode] = useState("");
  const [notes, setNotes] = useState("");
  const [submitted, setSubmitted] = useState<SubmittedPartnerApplication | null>(
    null,
  );

  useEffect(() => {
    if (!requestedPlanCode && plans.length > 0) {
      setRequestedPlanCode(plans[0].code);
    }
  }, [plans, requestedPlanCode]);

  const mutation = useMutation({
    mutationFn: submitPartnerApplication,
    onSuccess: (res) => {
      setSubmitted(res);
      toast.success("Đã tiếp nhận hồ sơ hợp tác chủ sân!");
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message ||
          "Không thể gửi hồ sơ. Vui lòng kiểm tra lại thông tin.",
      );
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const courtsCount = Number(totalCourts);
    if (!Number.isInteger(courtsCount) || courtsCount < 1 || courtsCount > 50) {
      toast.error("Số lượng sân phải từ 1 đến 50.");
      return;
    }
    mutation.mutate({
      applicantName: applicantName.trim(),
      applicantEmail: applicantEmail.trim(),
      applicantPhone: applicantPhone.trim(),
      centerName: centerName.trim(),
      address: address.trim(),
      totalCourts: courtsCount,
      ...(requestedPlanCode ? { requestedPlanCode } : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    });
  };

  return (
    <main className="min-h-screen bg-slate-50 pt-24 pb-16">
      <section className="mx-auto max-w-6xl px-4 sm:px-6">
        {/* Hero */}
        <div className="rounded-3xl bg-gradient-to-br from-emerald-900 via-emerald-800 to-teal-700 text-white p-8 sm:p-12 shadow-xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 text-emerald-100 text-xs font-semibold mb-4">
            <Sparkles size={14} aria-hidden="true" />
            <span>Dành cho Chủ sân & Chuỗi CLB Cầu Lông</span>
          </div>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight max-w-3xl">
            Số hóa vận hành cụm sân với ĐẶT SÂN 247 — 0% hoa hồng mỗi đơn đặt
          </h1>
          <p className="mt-4 text-emerald-100 max-w-2xl text-base sm:text-lg leading-relaxed">
            Tiền đặt sân của khách chuyển thẳng về tài khoản VietQR / PayOS của
            cụm sân. Chủ sân chỉ trả phí thuê bao SaaS cố định minh bạch theo
            chu kỳ.
          </p>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="rounded-2xl bg-white/10 backdrop-blur-xs p-4 border border-white/15">
              <Wallet size={20} className="text-amber-300 mb-2" aria-hidden="true" />
              <div className="font-semibold text-sm">Tiền về thẳng chủ sân</div>
              <p className="text-xs text-emerald-100 mt-1">
                Hỗ trợ VietQR quét mã duyệt nhanh tại quầy hoặc PayOS tự động
                theo từng cụm sân.
              </p>
            </div>
            <div className="rounded-2xl bg-white/10 backdrop-blur-xs p-4 border border-white/15">
              <CreditCard size={20} className="text-amber-300 mb-2" aria-hidden="true" />
              <div className="font-semibold text-sm">Thuê bao SaaS cố định</div>
              <p className="text-xs text-emerald-100 mt-1">
                Không cắt phần trăm doanh thu đặt sân, dễ dàng dự toán chi phí
                vận hành.
              </p>
            </div>
            <div className="rounded-2xl bg-white/10 backdrop-blur-xs p-4 border border-white/15">
              <ShieldCheck size={20} className="text-amber-300 mb-2" aria-hidden="true" />
              <div className="font-semibold text-sm">Phân quyền Nhân viên quầy</div>
              <p className="text-xs text-emerald-100 mt-1">
                Cấp tài khoản riêng cho nhân viên trực sân check-in, nhận khách
                vãng lai và đặt cố định.
              </p>
            </div>
          </div>
        </div>

        {/* Plans */}
        <div className="mt-12">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 mb-6">
            <div>
              <h2 className="text-2xl font-bold text-slate-900">
                Bảng giá gói dịch vụ SaaS
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Chọn gói phù hợp để đính kèm vào hồ sơ đăng ký hợp tác.
              </p>
            </div>
          </div>

          {plansQuery.isLoading ? (
            <p className="text-sm text-slate-500">Đang tải danh sách gói...</p>
          ) : plans.length === 0 ? (
            <div className="rounded-2xl bg-white border border-slate-200 p-6 text-sm text-slate-600">
              Bảng giá mặc định sẽ được tư vấn khi Super Admin liên hệ xác minh
              hồ sơ.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {plans.map((plan) => {
                const selected = requestedPlanCode === plan.code;
                return (
                  <button
                    key={plan.id}
                    type="button"
                    onClick={() => setRequestedPlanCode(plan.code)}
                    className={`text-left rounded-2xl p-5 border transition-all cursor-pointer bg-white ${
                      selected
                        ? "border-emerald-600 ring-2 ring-emerald-500/20 shadow-md"
                        : "border-slate-200 hover:border-emerald-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700">
                        {cycleLabel(plan.billingCycle)}
                      </span>
                      {selected && (
                        <CheckCircle2
                          size={18}
                          className="text-emerald-600"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <h3 className="mt-3 text-base font-bold text-slate-900">
                      {plan.name}
                    </h3>
                    <div className="mt-2 text-2xl font-bold text-emerald-700">
                      {formatVnd(plan.priceVnd)}
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      Thời hạn {plan.durationDays} ngày
                      {plan.maxCourts
                        ? ` · Tối đa ${plan.maxCourts} sân`
                        : " · Không giới hạn sân"}
                    </div>
                    {plan.description && (
                      <p className="mt-3 text-xs text-slate-600 leading-relaxed">
                        {plan.description}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Form */}
        <div className="mt-12 rounded-3xl bg-white border border-slate-200/90 shadow-sm p-6 sm:p-10">
          <div className="flex items-center gap-2.5 mb-6">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <Building2 size={20} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-900">
                Đăng ký trở thành đối tác cụm sân
              </h2>
              <p className="text-sm text-slate-600">
                Điền thông tin chủ sân và cơ sở. Sau khi xác minh, Super Admin
                sẽ cấp tài khoản quản trị riêng cho bạn.
              </p>
            </div>
          </div>

          {submitted ? (
            <div
              role="status"
              className="rounded-2xl bg-emerald-50 border border-emerald-200 p-6 text-emerald-950"
            >
              <div className="flex items-center gap-2 font-bold text-lg text-emerald-800">
                <BadgeCheck size={22} aria-hidden="true" />
                <span>Đã gửi hồ sơ hợp tác thành công!</span>
              </div>
              <p className="mt-2 text-sm text-emerald-900">
                Mã hồ sơ: <code className="font-mono font-semibold">{submitted.id}</code>{" "}
                — Cụm sân <strong>{submitted.centerName}</strong>.
              </p>
              <p className="mt-1 text-sm text-emerald-800">
                Đội ngũ vận hành sẽ liên hệ xác minh và cấp tài khoản{" "}
                <code>center_manager</code> kèm mật khẩu tạm cho trang quản trị.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSubmitted(null);
                  setCenterName("");
                  setAddress("");
                  setNotes("");
                }}
                className="mt-4 inline-flex items-center px-4 py-2 rounded-xl bg-emerald-700 text-white text-sm font-medium hover:bg-emerald-800 cursor-pointer"
              >
                Gửi thêm hồ sơ khác
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Họ và tên người đại diện *
                </label>
                <input
                  type="text"
                  required
                  value={applicantName}
                  onChange={(e) => setApplicantName(e.target.value)}
                  placeholder="Nguyễn Văn An"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Email quản lý (dùng đăng nhập Admin) *
                </label>
                <input
                  type="email"
                  required
                  value={applicantEmail}
                  onChange={(e) => setApplicantEmail(e.target.value)}
                  placeholder="chusan@cumsancaugiay.vn"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Số điện thoại liên hệ *
                </label>
                <input
                  type="tel"
                  required
                  value={applicantPhone}
                  onChange={(e) => setApplicantPhone(e.target.value)}
                  placeholder="0912345678"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Tên cụm sân *
                </label>
                <input
                  type="text"
                  required
                  value={centerName}
                  onChange={(e) => setCenterName(e.target.value)}
                  placeholder="CLB Cầu Lông Sao Mai"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Địa chỉ cụm sân *
                </label>
                <input
                  type="text"
                  required
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="128 Xuân Thủy, Cầu Giấy, Hà Nội"
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Số lượng sân *
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    required
                    value={totalCourts}
                    onChange={(e) => setTotalCourts(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Gói mong muốn
                  </label>
                  <select
                    value={requestedPlanCode}
                    onChange={(e) => setRequestedPlanCode(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="">Tư vấn thêm</option>
                    {plans.map((p) => (
                      <option key={p.id} value={p.code}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Ghi chú thêm (khung giờ mở cửa, nhu cầu PayOS / chi nhánh...)
                </label>
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ví dụ: Sân thảm tiêu chuẩn BWF, mở cửa 05:00 - 23:00 mỗi ngày."
                  className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <div className="md:col-span-2 flex justify-end">
                <button
                  type="submit"
                  disabled={mutation.isPending}
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-semibold shadow-sm cursor-pointer transition-colors"
                >
                  {mutation.isPending
                    ? "Đang gửi hồ sơ..."
                    : "Gửi hồ sơ đăng ký đối tác"}
                </button>
              </div>
            </form>
          )}
        </div>
      </section>
    </main>
  );
}
