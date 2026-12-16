import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import ProfilePage from "../../src/features/identity/pages/ProfilePage.jsx";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";
import http from "../../src/shared/api/http.js";
vi.mock("../../src/shared/api/http.js", () => ({
  default: { get: vi.fn(), patch: vi.fn(), post: vi.fn() },
}));

describe("personal profile", () => {
  it("loads the profile and saves only name and phone", async () => {
    const profile = {
      userId: "user-1",
      name: "Customer",
      email: "customer@example.test",
      phone: null,
      role: "user",
    };
    http.get.mockResolvedValueOnce({ data: { profile } });
    http.patch.mockResolvedValueOnce({
      data: { profile: { ...profile, name: "Updated", phone: "+84912345678" } },
    });
    const setUser = vi.fn();
    render(
      <MemoryRouter>
        <SessionContext.Provider
          value={{ user: profile, loading: false, setUser }}
        >
          <ProfilePage />
        </SessionContext.Provider>
      </MemoryRouter>,
    );
    const name = await screen.findByLabelText("Họ và tên");
    fireEvent.change(name, { target: { value: "Updated" } });
    fireEvent.change(screen.getByLabelText("Số điện thoại"), {
      target: { value: "+84912345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lưu hồ sơ" }));
    await screen.findByText("Đã lưu hồ sơ.");
    expect(http.get).toHaveBeenCalledWith("/api/identity/me");
    expect(http.patch).toHaveBeenCalledWith("/api/identity/me", {
      name: "Updated",
      phone: "+84912345678",
    });
    await waitFor(() =>
      expect(setUser).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Updated" }),
      ),
    );
  });
  it("asks anonymous visitors to sign in", () => {
    render(
      <MemoryRouter>
        <SessionContext.Provider value={{ user: null, loading: false }}>
          <ProfilePage />
        </SessionContext.Provider>
      </MemoryRouter>,
    );
    expect(screen.getByText("Vui lòng đăng nhập để xem hồ sơ.")).toBeVisible();
  });
  it("uploads an avatar image and updates the profile session", async () => {
    const profile = {
      userId: "user-1",
      name: "Customer",
      email: "customer@example.test",
      phone: null,
      avatarFileId: null,
      avatarUrl: null,
      role: "user",
    };
    const avatarUrl = "https://cdn.example.test/avatars/user-1.png";
    http.get.mockResolvedValueOnce({ data: { profile } });
    http.post.mockResolvedValueOnce({
      data: { id: "file-avatar-1", url: avatarUrl },
    });
    http.patch.mockResolvedValueOnce({
      data: {
        profile: {
          ...profile,
          avatarFileId: "file-avatar-1",
          avatarUrl,
        },
      },
    });
    const setUser = vi.fn();
    render(
      <MemoryRouter>
        <SessionContext.Provider
          value={{ user: profile, loading: false, setUser }}
        >
          <ProfilePage />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    const fileInput = await screen.findByLabelText("Đổi ảnh đại diện");
    const file = new File([new Uint8Array([137, 80, 78, 71])], "avatar.png", {
      type: "image/png",
    });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await screen.findByText("Đã cập nhật ảnh đại diện.");
    expect(http.post).toHaveBeenCalledWith(
      "/api/storage/files",
      expect.any(FormData),
      expect.objectContaining({
        headers: expect.objectContaining({
          "Idempotency-Key": expect.any(String),
        }),
      }),
    );
    expect(http.patch).toHaveBeenCalledWith("/api/identity/me", {
      avatarFileId: "file-avatar-1",
      avatarUrl,
    });
    await waitFor(() =>
      expect(setUser).toHaveBeenCalledWith(
        expect.objectContaining({
          avatarFileId: "file-avatar-1",
          avatarUrl,
          avatar_url: avatarUrl,
        }),
      ),
    );
  });
});
