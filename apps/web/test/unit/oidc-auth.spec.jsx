import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import OidcCallbackPage from "../../src/features/identity/pages/OidcCallbackPage.jsx";
import LoginModal from "../../src/shared/ui/LoginModal.jsx";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";
import * as oidc from "../../src/shared/auth/oidc.js";
import http from "../../src/shared/api/http.js";

describe("web OIDC PKCE & Google flow", () => {
  const originalAdapter = http.defaults.adapter;

  afterEach(() => {
    http.defaults.adapter = originalAdapter;
    oidc.resetOidcCacheForTests();
    vi.restoreAllMocks();
    delete window.__BADMINTON_SESSION__;
  });

  it("completes OIDC callback for user role and updates session", async () => {
    vi.spyOn(oidc, "completeOidcCallback").mockResolvedValue({
      user: {
        access_token: "kc-web-jwt",
        expires_at: Math.floor(Date.now() / 1000) + 900,
      },
      returnTo: "/my-bookings",
    });

    http.defaults.adapter = async (config) => {
      expect(config.url).toBe("/api/auth/me");
      expect(config.headers.Authorization).toBe("Bearer kc-web-jwt");
      return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: {
          profile: {
            userId: "user-google-1",
            email: "player@gmail.com",
            role: "user",
            name: "Google Player",
          },
        },
      };
    };

    const updateSession = vi.fn();
    render(
      <SessionContext.Provider
        value={{
          user: null,
          updateSession,
          clearSession: vi.fn(),
          logout: vi.fn(),
        }}
      >
        <MemoryRouter initialEntries={["/auth/callback?code=abc"]}>
          <Routes>
            <Route path="/auth/callback" element={<OidcCallbackPage />} />
            <Route path="/my-bookings" element={<h1>Lịch đặt sân</h1>} />
          </Routes>
        </MemoryRouter>
      </SessionContext.Provider>,
    );

    expect(
      await screen.findByRole("heading", { name: "Lịch đặt sân" }),
    ).toBeInTheDocument();
    expect(updateSession).toHaveBeenCalledWith(
      expect.objectContaining({
        accessToken: "kc-web-jwt",
        profile: expect.objectContaining({ userId: "user-google-1" }),
      }),
    );
  });

  it("blocks admin account on player portal OIDC callback", async () => {
    vi.spyOn(oidc, "completeOidcCallback").mockResolvedValue({
      user: { access_token: "kc-admin-jwt", expires_at: 9999999999 },
      returnTo: null,
    });
    http.defaults.adapter = async (config) => ({
      status: 200,
      statusText: "OK",
      headers: {},
      config,
      data: {
        profile: { userId: "mgr-1", role: "center_manager", name: "Manager" },
      },
    });

    const clearSession = vi.fn();
    render(
      <SessionContext.Provider
        value={{
          user: null,
          updateSession: vi.fn(),
          clearSession,
          logout: vi.fn(),
        }}
      >
        <MemoryRouter initialEntries={["/auth/callback?code=abc"]}>
          <Routes>
            <Route path="/auth/callback" element={<OidcCallbackPage />} />
          </Routes>
        </MemoryRouter>
      </SessionContext.Provider>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /cổng Quản trị/i,
    );
    expect(clearSession).toHaveBeenCalled();
  });

  it("triggers Google Sign-In with kc_idp_hint=google when oidcEnabled", async () => {
    const loginWithOidc = vi.fn().mockResolvedValue(undefined);
    if (!HTMLDialogElement.prototype.showModal) {
      HTMLDialogElement.prototype.showModal = function showModal() {
        this.open = true;
      };
    }
    if (!HTMLDialogElement.prototype.close) {
      HTMLDialogElement.prototype.close = function close() {
        this.open = false;
      };
    }

    render(
      <MemoryRouter>
        <SessionContext.Provider value={{ oidcEnabled: true, loginWithOidc }}>
          <LoginModal isOpen={true} onClose={vi.fn()} onSubmit={vi.fn()} />
        </SessionContext.Provider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole("button", { name: /Tiếp tục với Google/i }));
    await waitFor(() => {
      expect(loginWithOidc).toHaveBeenCalledWith(
        expect.objectContaining({ kcIdpHint: "google" }),
      );
    });
  });
});
