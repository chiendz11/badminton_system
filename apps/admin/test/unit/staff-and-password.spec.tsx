import { useContext } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "../../src/shared/api/http.js";
import { SessionContext, SessionProvider } from "../../src/shared/session/SessionContext.jsx";
import { ALL_BRANCHES, BranchProvider, useBranch } from "../../src/shared/branch/BranchContext";
import BranchSwitcher from "../../src/shared/branch/BranchSwitcher";
import AdminLayout from "../../src/shared/ui/AdminLayout.jsx";
import { ChatProvider } from "../../src/shared/chat/ChatContext.jsx";
import ForceChangePasswordPage from "../../src/features/identity/pages/ForceChangePasswordPage";
import StaffManagementPage from "../../src/features/identity/pages/StaffManagementPage";

function LocationProbe() {
  return <p data-testid="location-path">{useLocation().pathname}</p>;
}

function BranchProbe() {
  const ctx = useBranch();
  return <p data-testid="selected-branch">{ctx?.selectedBranchId ?? ""}</p>;
}

function makeTestJwt(expOffsetSeconds = 900) {
  const payload = btoa(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expOffsetSeconds }),
  );
  return `header.${payload}.signature`;
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
      mutations: { retry: false },
    },
  });
}

declare global {
  interface Window {
    __BADMINTON_SESSION__?: unknown;
  }
}

function ForceChangePasswordGuard() {
  const session = useContext(SessionContext) as { admin?: unknown } | null;
  if (!session?.admin) return <p>No session</p>;
  return <ForceChangePasswordPage />;
}

beforeEach(() => {
  window.__BADMINTON_SESSION__ = null;
  sessionStorage.clear();
});

afterEach(() => {
  window.__BADMINTON_SESSION__ = null;
  sessionStorage.clear();
});

describe("Wave 1 PR #2: force password change, staff gating, staff CRUD, branch switcher", () => {
  it("redirects mustChangePassword users to /change-password and unlocks session after password change", async () => {
    const calls: Array<{ method?: string; url?: string; data?: string }> = [];
    http.defaults.adapter = async (config) => {
      calls.push({ method: config.method, url: config.url, data: config.data });
      if (config.url === "/api/auth/me") {
        return {
          data: {
            profile: {
              userId: "staff-1",
              role: "staff",
              name: "Nhân viên Quầy 1",
              email: "staff1@example.com",
              mustChangePassword: true,
              staffCenterId: "center-a",
            },
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/auth/change-password") {
        return {
          data: {
            accessToken: "fresh-token",
            expiresIn: 900,
            profile: {
              userId: "staff-1",
              role: "staff",
              name: "Nhân viên Quầy 1",
              email: "staff1@example.com",
              mustChangePassword: false,
              staffCenterId: "center-a",
            },
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      return { data: {}, status: 200, statusText: "OK", headers: {}, config };
    };

    const queryClient = makeQueryClient();
    const initialSession = {
      accessToken: makeTestJwt(),
      expiresIn: 900,
      profile: {
        userId: "staff-1",
        role: "staff",
        name: "Nhân viên Quầy 1",
        email: "staff1@example.com",
        mustChangePassword: true,
        staffCenterId: "center-a",
      },
    };

    render(
      <QueryClientProvider client={queryClient}>
        <SessionProvider session={initialSession}>
          <ChatProvider>
            <MemoryRouter initialEntries={["/center-status"]}>
              <LocationProbe />
              <Routes>
                <Route path="/change-password" element={<ForceChangePasswordGuard />} />
                <Route element={<AdminLayout />}>
                  <Route path="/dashboard" element={<h1>Trang quản trị</h1>} />
                  <Route path="/center-status" element={<h1>Trạng thái sân</h1>} />
                </Route>
              </Routes>
            </MemoryRouter>
          </ChatProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole("heading", { name: "Đổi mật khẩu cá nhân" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("location-path")).toHaveTextContent("/change-password");

    fireEvent.change(screen.getByLabelText("Mật khẩu hiện tại (do quản lý cấp)"), {
      target: { value: "TempPass#1" },
    });
    fireEvent.change(screen.getByLabelText("Mật khẩu mới (8–72 ký tự)"), {
      target: { value: "NewSecurePass#2" },
    });
    fireEvent.change(screen.getByLabelText("Xác nhận mật khẩu mới"), {
      target: { value: "NewSecurePass#2" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: /Lưu mật khẩu mới & Tiếp tục/i }),
    );

    expect(
      await screen.findByRole("heading", { name: "Trạng thái sân" }),
    ).toBeInTheDocument();

    const changeCall = calls.find((c) => c.url === "/api/auth/change-password");
    expect(changeCall).toBeDefined();
    expect(JSON.parse(changeCall!.data!)).toEqual({
      currentPassword: "TempPass#1",
      newPassword: "NewSecurePass#2",
    });
  });

  it("restricts staff navigation and redirects staff away from /users and /staff", async () => {
    http.defaults.adapter = async (config) => {
      if (config.url === "/api/auth/me") {
        return {
          data: {
            profile: {
              userId: "staff-2",
              role: "staff",
              name: "Staff Two",
              mustChangePassword: false,
              staffCenterId: "center-a",
            },
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/identity/centers/mine") {
        return {
          data: {
            role: "staff",
            staffCenterId: "center-a",
            managedCenterIds: ["center-a"],
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/graphql") {
        return {
          data: {
            data: {
              centers: [{ centerId: "center-a", name: "Cơ sở Cầu Giấy" }],
            },
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      return { data: { unreadCount: 0 }, status: 200, statusText: "OK", headers: {}, config };
    };

    const queryClient = makeQueryClient();
    const staffSession = {
      accessToken: makeTestJwt(),
      expiresIn: 900,
      profile: {
        userId: "staff-2",
        role: "staff",
        name: "Staff Two",
        mustChangePassword: false,
        staffCenterId: "center-a",
      },
    };

    render(
      <QueryClientProvider client={queryClient}>
        <SessionProvider session={staffSession}>
          <ChatProvider>
            <MemoryRouter initialEntries={["/staff"]}>
              <LocationProbe />
              <Routes>
                <Route element={<AdminLayout />}>
                  <Route path="/dashboard" element={<h1>Trang quản trị</h1>} />
                  <Route path="/staff" element={<h1>Quản lý nhân viên</h1>} />
                  <Route path="/users" element={<h1>Quản lý người dùng</h1>} />
                  <Route path="/center-status" element={<h1>Trạng thái sân</h1>} />
                </Route>
              </Routes>
            </MemoryRouter>
          </ChatProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByRole("heading", { name: "Trạng thái sân" }),
    ).toBeInTheDocument();
    expect(screen.getByTestId("location-path")).toHaveTextContent("/center-status");
    expect(screen.getByRole("link", { name: /Lịch sân & Quầy/i })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Thông báo/i })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Bảng điều khiển/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /^Nhân viên$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Quản lý người dùng/i })).not.toBeInTheDocument();
    expect(await screen.findByText("Cơ sở Cầu Giấy")).toBeInTheDocument();
  });

  it("allows center_manager to list, create, and lock staff and switch branches", async () => {
    const staffRows = [
      {
        userId: "staff-1",
        email: "lan@example.com",
        name: "Nguyễn Thị Lan",
        phone: "0901234567",
        role: "staff",
        isActive: true,
        mustChangePassword: false,
        staffCenterId: "center-a",
      },
    ];
    const patchBodies: Array<Record<string, unknown>> = [];

    http.defaults.adapter = async (config) => {
      if (config.url === "/api/auth/me") {
        return {
          data: {
            profile: {
              userId: "mgr-1",
              role: "center_manager",
              name: "Quản lý Hùng",
              mustChangePassword: false,
            },
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/identity/centers/mine") {
        return {
          data: {
            role: "center_manager",
            staffCenterId: null,
            managedCenterIds: ["center-a", "center-b"],
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/graphql") {
        return {
          data: {
            data: {
              centers: [
                { centerId: "center-a", name: "Cơ sở Cầu Giấy" },
                { centerId: "center-b", name: "Cơ sở Thanh Xuân" },
              ],
            },
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/identity/staff" && config.method === "get") {
        return {
          data: {
            items: [...staffRows],
            page: 1,
            limit: 20,
            total: staffRows.length,
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/identity/staff" && config.method === "post") {
        const body = JSON.parse(config.data as string);
        const created = {
          userId: "staff-2",
          email: body.email,
          name: body.name,
          phone: body.phone || null,
          role: "staff",
          isActive: true,
          mustChangePassword: true,
          staffCenterId: body.centerId,
        };
        staffRows.push(created);
        return {
          data: { staff: created },
          status: 201,
          statusText: "Created",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/identity/staff/staff-1" && config.method === "patch") {
        const body = JSON.parse(config.data as string) as Record<string, unknown>;
        patchBodies.push(body);
        staffRows[0] = { ...staffRows[0], isActive: Boolean(body.isActive) };
        return {
          data: { staff: staffRows[0] },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      return { data: {}, status: 200, statusText: "OK", headers: {}, config };
    };

    const queryClient = makeQueryClient();
    const managerSession = {
      accessToken: makeTestJwt(),
      expiresIn: 900,
      profile: {
        userId: "mgr-1",
        role: "center_manager",
        name: "Quản lý Hùng",
        mustChangePassword: false,
      },
    };

    render(
      <QueryClientProvider client={queryClient}>
        <SessionProvider session={managerSession}>
          <BranchProvider>
            <div className="p-4">
              <BranchSwitcher />
              <BranchProbe />
            </div>
            <StaffManagementPage />
          </BranchProvider>
        </SessionProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Nguyễn Thị Lan")).toBeInTheDocument();

    // Branch switcher starts at ALL and switches to center-b
    const branchSelect = await screen.findByLabelText("Chọn chi nhánh");
    expect(screen.getByTestId("selected-branch")).toHaveTextContent(ALL_BRANCHES);
    fireEvent.change(branchSelect, { target: { value: "center-b" } });
    expect(screen.getByTestId("selected-branch")).toHaveTextContent("center-b");

    // Open create staff modal and create staff
    fireEvent.click(screen.getByRole("button", { name: /Thêm nhân viên/i }));
    fireEvent.change(screen.getByLabelText(/Chi nhánh làm việc/i), {
      target: { value: "center-b" },
    });
    fireEvent.change(screen.getByLabelText(/Họ tên nhân viên/i), {
      target: { value: "Trần Minh Quân" },
    });
    fireEvent.change(screen.getByLabelText(/Email đăng nhập/i), {
      target: { value: "quan@example.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Tạo nhân viên/i }));

    expect(
      await screen.findByText(/Thông tin đăng nhập ban đầu cho Trần Minh Quân/i),
    ).toBeInTheDocument();

    // Lock existing staff member with reason
    const lockButtons = await screen.findAllByRole("button", { name: /^Khóa$/i });
    fireEvent.click(lockButtons[0]);
    fireEvent.change(screen.getByLabelText(/Lý do thao tác/i), {
      target: { value: "Nghỉ phép dài hạn" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Xác nhận khóa/i }));

    await waitFor(() => {
      expect(patchBodies).toEqual([
        { isActive: false, reason: "Nghỉ phép dài hạn" },
      ]);
    });
  });
});
