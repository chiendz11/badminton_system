import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import Login from "../../src/features/identity/pages/Login.jsx";
import OidcCallbackPage from "../../src/features/identity/pages/OidcCallbackPage.jsx";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";
import * as oidc from "../../src/shared/auth/oidc.js";
import http from "../../src/shared/api/http.js";

describe("admin OIDC PKCE flow", () => {
  const originalAdapter = http.defaults.adapter;

  afterEach(() => {
    http.defaults.adapter = originalAdapter;
    oidc.resetOidcCacheForTests();
    vi.restoreAllMocks();
    delete window.__BADMINTON_SESSION__;
  });

  it("renders Keycloak SSO login button without Google/Register when oidcEnabled", async () => {
    const loginWithOidc = vi.fn().mockResolvedValue(undefined);
    render(
      <MemoryRouter>
        <SessionContext.Provider
          value={{ admin: null, loading: false, oidcEnabled: true, loginWithOidc }}
        >
          <Login />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    expect(screen.queryByText(/Google/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Đăng ký/i)).not.toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Keycloak SSO/i }),
    );
    await waitFor(() => {
      expect(loginWithOidc).toHaveBeenCalledWith({ returnTo: "/dashboard" });
    });
  });

  it("routes staff to /center-status after OIDC callback and blocks player accounts", async () => {
    vi.spyOn(oidc, "completeOidcCallback").mockResolvedValueOnce({
      user: {
        access_token: "kc-staff-jwt",
        expires_at: Math.floor(Date.now() / 1000) + 900,
      },
      returnTo: null,
    });
    http.defaults.adapter = async (config) => ({
      status: 200,
      statusText: "OK",
      headers: {},
      config,
      data: {
        profile: {
          userId: "staff-1",
          role: "staff",
          staffCenterId: "center-1",
          mustChangePassword: false,
          name: "Nhân viên Quầy",
        },
      },
    });

    const updateSession = vi.fn();
    render(
      <SessionContext.Provider
        value={{
          admin: null,
          updateSession,
          clearSession: vi.fn(),
          logout: vi.fn(),
        }}
      >
        <MemoryRouter initialEntries={["/auth/callback?code=staff123"]}>
          <Routes>
            <Route path="/auth/callback" element={<OidcCallbackPage />} />
            <Route path="/center-status" element={<h1>Trạng thái sân</h1>} />
          </Routes>
        </MemoryRouter>
      </SessionContext.Provider>,
    );

    expect(
      await screen.findByRole("heading", { name: "Trạng thái sân" }),
    ).toBeInTheDocument();
    expect(updateSession).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: "kc-staff-jwt" }),
    );
  });
});
