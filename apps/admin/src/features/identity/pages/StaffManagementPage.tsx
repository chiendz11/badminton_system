import { useContext, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";
import {
  Check,
  Copy,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Unlock,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { ALL_BRANCHES, useBranch } from "../../../shared/branch/BranchContext";
import { ROLES } from "../../../shared/constants/roles.js";
import {
  createStaff,
  listStaff,
  updateStaff,
  type StaffMember,
} from "../api/staff";

function generateTempPassword(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$";
  let result = "Staff@";
  for (let i = 0; i < 6; i++) {
    result += chars[Math.floor(Math.random() * chars.length)];
  }
  return result;
}

export default function StaffManagementPage() {
  const session = useContext(SessionContext) as {
    admin?: { userId: string; role: string } | null;
  } | null;
  const branchCtx = useBranch();
  const queryClient = useQueryClient();

  const branches = useMemo(
    () => branchCtx?.branches ?? [],
    [branchCtx?.branches],
  );
  const selectedBranchId = branchCtx?.selectedBranchId ?? ALL_BRANCHES;

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "locked">("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [lockingStaff, setLockingStaff] = useState<StaffMember | null>(null);
  const [createdCredentials, setCreatedCredentials] = useState<{
    email: string;
    password: string;
    name: string;
  } | null>(null);
  const [copiedCreds, setCopiedCreds] = useState(false);

  // Create form state
  const [newEmail, setNewEmail] = useState("");
  const [newName, setNewName] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newPassword, setNewPassword] = useState(() => generateTempPassword());
  const [newCenterId, setNewCenterId] = useState("");

  // Edit form state
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");

  // Lock/Unlock reason
  const [lockReason, setLockReason] = useState("");

  const isStaffForbidden =
    session?.admin?.role !== ROLES.CENTER_MANAGER &&
    session?.admin?.role !== ROLES.SUPER_ADMIN;

  const branchNameById = useMemo(
    () => new Map(branches.map((b) => [b.centerId, b.name])),
    [branches],
  );

  const staffQuery = useQuery({
    queryKey: ["admin", "staff", selectedBranchId, statusFilter, search],
    enabled: !isStaffForbidden,
    queryFn: () =>
      listStaff({
        centerId: selectedBranchId,
        isActive:
          statusFilter === "all" ? undefined : statusFilter === "active",
        search,
        limit: 100,
      }),
  });

  const createMutation = useMutation({
    mutationFn: createStaff,
    onSuccess: (_res, variables) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "staff"] });
      setCreatedCredentials({
        email: variables.email,
        password: variables.password,
        name: variables.name,
      });
      setCopiedCreds(false);
      setCreateOpen(false);
      setNewEmail("");
      setNewName("");
      setNewPhone("");
      setNewPassword(generateTempPassword());
      toast.success("Đã tạo tài khoản nhân viên trực sân.");
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message || "Không thể tạo nhân viên.",
      );
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({
      userId,
      patch,
    }: {
      userId: string;
      patch: Parameters<typeof updateStaff>[1];
    }) => updateStaff(userId, patch),
    onSuccess: (res) => {
      void queryClient.invalidateQueries({ queryKey: ["admin", "staff"] });
      setEditingStaff(null);
      setLockingStaff(null);
      setLockReason("");
      toast.success(
        res.staff.isActive
          ? "Đã cập nhật thông tin nhân viên."
          : "Đã khóa tài khoản nhân viên & thu hồi phiên ngay lập tức.",
      );
    },
    onError: (err: unknown) => {
      const apiErr = err as { response?: { data?: { message?: string } } };
      toast.error(
        apiErr?.response?.data?.message || "Cập nhật nhân viên thất bại.",
      );
    },
  });

  if (isStaffForbidden) {
    return (
      <main className="mx-auto max-w-4xl px-4 py-12 text-center text-slate-600">
        Bạn không có quyền truy cập trang Quản lý nhân viên.
      </main>
    );
  }

  function openCreateModal() {
    const defaultBranch =
      selectedBranchId !== ALL_BRANCHES
        ? selectedBranchId
        : branches[0]?.centerId || "";
    setNewCenterId(defaultBranch);
    setNewPassword(generateTempPassword());
    setCreateOpen(true);
  }

  function handleCreateSubmit(event: FormEvent) {
    event.preventDefault();
    if (!newCenterId) {
      toast.error("Vui lòng chọn chi nhánh cho nhân viên.");
      return;
    }
    createMutation.mutate({
      email: newEmail.trim().toLowerCase(),
      name: newName.trim(),
      phone: newPhone.trim() ? newPhone.trim() : null,
      password: newPassword,
      centerId: newCenterId,
    });
  }

  function openEditModal(member: StaffMember) {
    setEditingStaff(member);
    setEditName(member.name);
    setEditPhone(member.phone || "");
  }

  function handleEditSubmit(event: FormEvent) {
    event.preventDefault();
    if (!editingStaff) return;
    updateMutation.mutate({
      userId: editingStaff.userId,
      patch: {
        name: editName.trim(),
        phone: editPhone.trim() ? editPhone.trim() : null,
      },
    });
  }

  function openLockModal(member: StaffMember) {
    setLockingStaff(member);
    setLockReason(
      member.isActive
        ? "Nhân viên nghỉ việc / bàn giao ca"
        : "Mở lại tài khoản nhân viên trực sân",
    );
  }

  function handleLockConfirm(event: FormEvent) {
    event.preventDefault();
    if (!lockingStaff || !lockReason.trim()) return;
    updateMutation.mutate({
      userId: lockingStaff.userId,
      patch: {
        isActive: !lockingStaff.isActive,
        reason: lockReason.trim(),
      },
    });
  }

  async function copyCredentials() {
    if (!createdCredentials) return;
    const text = `Tài khoản Quản trị sân (${createdCredentials.name}):\nEmail: ${createdCredentials.email}\nMật khẩu ban đầu: ${createdCredentials.password}\n(Vui lòng đổi mật khẩu riêng ở lần đăng nhập đầu tiên)`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCreds(true);
      toast.success("Đã sao chép thông tin đăng nhập.");
    } catch {
      toast.error("Trình duyệt không hỗ trợ copy tự động.");
    }
  }

  const items = staffQuery.data?.items ?? [];

  return (
    <main className="mx-auto max-w-7xl px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <Users size={24} className="text-emerald-600" aria-hidden="true" />
            <span>Nhân viên trực sân</span>
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Tạo tài khoản nhân viên (`staff`) theo chi nhánh với mật khẩu ban đầu;
            nhân viên bắt buộc đổi mật khẩu ở lần đăng nhập đầu tiên.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 shadow-sm transition-colors cursor-pointer"
        >
          <UserPlus size={16} aria-hidden="true" />
          <span>Thêm nhân viên</span>
        </button>
      </div>

      {createdCredentials && (
        <div
          role="status"
          className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="space-y-1 text-sm text-emerald-950">
            <p className="font-semibold flex items-center gap-1.5">
              <KeyRound size={15} className="text-emerald-700" aria-hidden="true" />
              <span>Thông tin đăng nhập ban đầu cho {createdCredentials.name}</span>
            </p>
            <p>
              Email: <code>{createdCredentials.email}</code> · Mật khẩu:{" "}
              <code>{createdCredentials.password}</code>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyCredentials}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white text-emerald-800 border border-emerald-300 text-xs font-semibold hover:bg-emerald-100 cursor-pointer"
            >
              {copiedCreds ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedCreds ? "Đã sao chép" : "Copy gửi Zalo"}</span>
            </button>
            <button
              type="button"
              aria-label="Đóng thông báo mật khẩu"
              onClick={() => setCreatedCredentials(null)}
              className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-100 cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4">
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <div className="relative flex-1 min-w-[220px]">
            <Search
              size={16}
              className="absolute left-3 top-2.5 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              placeholder="Tìm theo tên, email hoặc số điện thoại…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/30"
            />
          </div>

          <select
            aria-label="Lọc trạng thái nhân viên"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as "all" | "active" | "locked")
            }
            className="px-3 py-2 rounded-xl border border-slate-200 text-sm bg-white"
          >
            <option value="all">Tất cả trạng thái</option>
            <option value="active">Đang hoạt động</option>
            <option value="locked">Đã khóa</option>
          </select>
        </div>

        {staffQuery.isLoading ? (
          <p className="py-10 text-center text-sm text-slate-500">
            Đang tải danh sách nhân viên…
          </p>
        ) : items.length === 0 ? (
          <div className="py-12 text-center text-slate-500 text-sm">
            Chưa có nhân viên nào phù hợp.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-3 px-3">Nhân viên</th>
                  <th className="py-3 px-3">SĐT</th>
                  <th className="py-3 px-3">Chi nhánh</th>
                  <th className="py-3 px-3">Trạng thái</th>
                  <th className="py-3 px-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((member) => {
                  const branchName =
                    (member.staffCenterId &&
                      branchNameById.get(member.staffCenterId)) ||
                    member.staffCenterId ||
                    "—";
                  return (
                    <tr key={member.userId} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3">
                        <div className="font-semibold text-slate-900">
                          {member.name}
                        </div>
                        <div className="text-xs text-slate-500">
                          {member.email}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-slate-700">
                        {member.phone || "—"}
                      </td>
                      <td className="py-3 px-3 text-slate-700">
                        {branchName}
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex flex-wrap gap-1.5">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${
                              member.isActive
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : "bg-rose-50 text-rose-700 border border-rose-200"
                            }`}
                          >
                            {member.isActive ? "Đang hoạt động" : "Đã khóa"}
                          </span>
                          {member.mustChangePassword && (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-800 border border-amber-200">
                              Chờ đổi mật khẩu
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openEditModal(member)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <Pencil size={13} />
                            <span>Sửa</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openLockModal(member)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer ${
                              member.isActive
                                ? "border-rose-200 text-rose-700 bg-rose-50 hover:bg-rose-100"
                                : "border-emerald-200 text-emerald-700 bg-emerald-50 hover:bg-emerald-100"
                            }`}
                          >
                            {member.isActive ? (
                              <>
                                <Lock size={13} />
                                <span>Khóa</span>
                              </>
                            ) : (
                              <>
                                <Unlock size={13} />
                                <span>Mở khóa</span>
                              </>
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {createOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-staff-title"
            className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 p-6"
          >
            <div className="flex items-center justify-between mb-4">
              <h2
                id="create-staff-title"
                className="text-lg font-bold text-slate-900"
              >
                Thêm nhân viên trực sân
              </h2>
              <button
                type="button"
                aria-label="Đóng"
                onClick={() => setCreateOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="space-y-3.5">
              <div>
                <label htmlFor="staff-center" className="block text-xs font-semibold text-slate-700 mb-1">
                  Chi nhánh làm việc
                </label>
                <select
                  id="staff-center"
                  required
                  value={newCenterId}
                  onChange={(e) => setNewCenterId(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="">-- Chọn chi nhánh --</option>
                  {branches.map((b) => (
                    <option key={b.centerId} value={b.centerId}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="staff-name" className="block text-xs font-semibold text-slate-700 mb-1">
                  Họ tên nhân viên
                </label>
                <input
                  id="staff-name"
                  type="text"
                  required
                  maxLength={150}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="staff-email" className="block text-xs font-semibold text-slate-700 mb-1">
                  Email đăng nhập
                </label>
                <input
                  id="staff-email"
                  type="email"
                  required
                  maxLength={254}
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="staff-phone" className="block text-xs font-semibold text-slate-700 mb-1">
                  Số điện thoại (tùy chọn)
                </label>
                <input
                  id="staff-phone"
                  type="tel"
                  maxLength={32}
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label htmlFor="staff-password" className="block text-xs font-semibold text-slate-700 mb-1">
                  Mật khẩu ban đầu (ép đổi ở lần đầu)
                </label>
                <div className="flex gap-2">
                  <input
                    id="staff-password"
                    type="text"
                    required
                    minLength={8}
                    maxLength={72}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setNewPassword(generateTempPassword())}
                    className="px-3 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    title="Tạo mật khẩu ngẫu nhiên"
                  >
                    <RefreshCw size={14} />
                  </button>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={createMutation.isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 disabled:opacity-60 cursor-pointer"
                >
                  <Plus size={15} />
                  <span>
                    {createMutation.isPending ? "Đang tạo…" : "Tạo nhân viên"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingStaff && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 p-6"
          >
            <h2 className="text-lg font-bold text-slate-900 mb-4">
              Cập nhật nhân viên
            </h2>
            <form onSubmit={handleEditSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Họ tên
                </label>
                <input
                  type="text"
                  required
                  maxLength={150}
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Số điện thoại
                </label>
                <input
                  type="tel"
                  maxLength={32}
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingStaff(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={updateMutation.isPending}
                  className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-sm font-semibold hover:bg-emerald-700 cursor-pointer"
                >
                  Lưu
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {lockingStaff && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md bg-white rounded-2xl shadow-xl border border-slate-200 p-6"
          >
            <h2 className="text-lg font-bold text-slate-900 mb-2">
              {lockingStaff.isActive
                ? `Khóa tài khoản ${lockingStaff.name}`
                : `Mở khóa tài khoản ${lockingStaff.name}`}
            </h2>
            <p className="text-xs text-slate-600 mb-4">
              {lockingStaff.isActive
                ? "Tài khoản bị khóa sẽ bị thu hồi phiên đăng nhập ngay lập tức, nhưng toàn bộ lịch sử check-in & giao ca vẫn được giữ nguyên."
                : "Cho phép nhân viên này đăng nhập lại vào đúng chi nhánh đã phân công."}
            </p>
            <form onSubmit={handleLockConfirm} className="space-y-4">
              <div>
                <label
                  htmlFor="lock-reason"
                  className="block text-xs font-semibold text-slate-700 mb-1"
                >
                  Lý do thao tác
                </label>
                <input
                  id="lock-reason"
                  type="text"
                  required
                  maxLength={1000}
                  value={lockReason}
                  onChange={(e) => setLockReason(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setLockingStaff(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-sm font-medium text-slate-700 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={updateMutation.isPending}
                  className={`px-4 py-2 rounded-xl text-white text-sm font-semibold cursor-pointer ${
                    lockingStaff.isActive
                      ? "bg-rose-600 hover:bg-rose-700"
                      : "bg-emerald-600 hover:bg-emerald-700"
                  }`}
                >
                  {lockingStaff.isActive ? "Xác nhận khóa" : "Xác nhận mở khóa"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </main>
  );
}
