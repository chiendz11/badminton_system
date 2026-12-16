import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, it, expect } from "vitest";
import Header from "../../src/shared/ui/Header.jsx";
import { SessionProvider } from "../../src/shared/session/SessionContext.jsx";
function header(session) {
  render(
    <MemoryRouter>
      <SessionProvider session={session}>
        <Header />
      </SessionProvider>
    </MemoryRouter>,
  );
}
describe("upstream customer navigation without excluded flows", () => {
  it("opens the personal profile from the account menu and closes the dropdown", () => {
    render(
      <MemoryRouter>
        <SessionProvider session={{ profile: { userId: "customer-1", name: "Khách hàng" } }}>
          <Header />
          <Routes>
            <Route path="/" element={null} />
            <Route path="/profile" element={<h1>Trang hồ sơ thử</h1>} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Khách hàng/ }));
    const link = screen.getByRole("link", { name: "Hồ sơ cá nhân" });
    expect(link).toHaveAttribute("href", "/profile");
    fireEvent.click(link);
    expect(screen.getByRole("heading", { name: "Trang hồ sơ thử" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Hồ sơ cá nhân" })).not.toBeInTheDocument();
  });
  it("keeps the original brand, booking/AI destinations and the public Chợ Pass link", () => {
    header(null);
    expect(
      screen.getByText("247", { exact: false, selector: "a.logo" }),
    ).toBeInTheDocument();
    for (const name of ["Trang Chủ", "Đặt Sân", "Trợ lý đặt sân", "Chợ Pass"])
      expect(screen.getByRole("link", { name })).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Đăng nhập/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Chợ Pass" })).toHaveAttribute("href", "/pass-market");
    expect(screen.queryByRole("link", { name: "Tin nhắn" })).not.toBeInTheDocument();
    expect(document.querySelector('a[href="/notifications"]')).toBeNull();
    expect(
      screen.queryByText(/Tin Tức|Chính Sách|Liên Hệ/i),
    ).not.toBeInTheDocument();
  });
  it("accepts a profile supplied by the host without implementing a login flow", () => {
    header({ profile: { userId: "customer-1", name: "Khách hàng" } });
    expect(screen.getByText("Khách hàng")).toBeInTheDocument();
    expect(document.querySelector('a[href="/notifications"]')).not.toBeNull();
    expect(screen.getByRole("link", { name: "Tin nhắn" })).toHaveAttribute("href", "/messages");
  });
  it("highlights the active navigation tab with aria-current=page", () => {
    render(
      <MemoryRouter initialEntries={["/social-sessions"]}>
        <SessionProvider session={null}>
          <Header />
        </SessionProvider>
      </MemoryRouter>,
    );
    expect(screen.getByRole("link", { name: "Giao lưu" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Trang Chủ" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Đặt Sân" })).not.toHaveAttribute("aria-current");
  });
});
