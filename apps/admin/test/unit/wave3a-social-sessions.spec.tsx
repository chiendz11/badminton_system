import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import http from "../../src/shared/api/http.js";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";
import { BranchContext } from "../../src/shared/branch/BranchContext";
import SocialSessionsAdminPage from "../../src/features/social-sessions/pages/SocialSessionsAdminPage";

const originalAdapter = http.defaults.adapter;

afterEach(() => {
  http.defaults.adapter = originalAdapter;
});

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

describe("Wave 3A Admin UI: Flow 12 Center SocialSessions & Check-in", () => {
  it("lists center sessions and lets staff check-in a participant", async () => {
    const calls: Array<{ url?: string; method?: string }> = [];
    http.defaults.adapter = async (config) => {
      calls.push({ url: config.url, method: config.method });
      if (config.url === "/api/booking/social-sessions") {
        return {
          data: {
            items: [
              {
                id: "sess-admin-1",
                hostType: "CENTER",
                hostUserId: "mgr-1",
                hostDisplayName: "Sân Cầu Giấy",
                centerId: "center-1",
                centerName: "Sân Cầu Giấy",
                courtNames: ["Sân 1"],
                startsAt: "2030-06-16T12:00:00.000Z",
                endsAt: "2030-06-16T14:00:00.000Z",
                title: "Xé vé Tối T6",
                skillLevel: "ALL",
                maxPlayers: 8,
                reservedSpots: 1,
                availableSpots: 7,
                feeMale: 70000,
                feeFemale: 50000,
                paymentMode: "PAY_AT_COURT",
                status: "OPEN",
                participantCount: 1,
              },
            ],
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/booking/social-sessions/sess-admin-1") {
        return {
          data: {
            id: "sess-admin-1",
            hostType: "CENTER",
            hostUserId: "mgr-1",
            hostDisplayName: "Sân Cầu Giấy",
            centerId: "center-1",
            centerName: "Sân Cầu Giấy",
            courtNames: ["Sân 1"],
            startsAt: "2030-06-16T12:00:00.000Z",
            endsAt: "2030-06-16T14:00:00.000Z",
            title: "Xé vé Tối T6",
            description: null,
            skillLevel: "ALL",
            maxPlayers: 8,
            reservedSpots: 1,
            availableSpots: 7,
            feeMale: 70000,
            feeFemale: 50000,
            paymentMode: "PAY_AT_COURT",
            status: "OPEN",
            participantCount: 1,
            canManage: true,
            participants: [
              {
                id: "part-1",
                sessionId: "sess-admin-1",
                userId: "player-2",
                displayName: "Minh Giao Lưu",
                phone: "0909123456",
                gender: "MALE",
                spotsCount: 1,
                totalFee: 70000,
                status: "CONFIRMED",
                paymentStatus: "UNPAID",
                paymentExpiresAt: null,
                checkedInAt: null,
                lateCancel: false,
                reputation: {
                  userId: "player-2",
                  completedCount: 3,
                  checkedInCount: 3,
                  noShowCount: 1,
                  lateCancelCount: 0,
                  hostedCompletedCount: 0,
                },
              },
            ],
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      return { data: { id: "sess-admin-1" }, status: 200, statusText: "OK", headers: {}, config };
    };

    render(
      <MemoryRouter>
        <QueryClientProvider client={makeClient()}>
          <SessionContext.Provider
            value={{ admin: { userId: "staff-1", role: "staff", staffCenterId: "center-1", name: "Staff" } } as never}
          >
            <BranchContext.Provider
              value={{
                branches: [{ centerId: "center-1", name: "Sân Cầu Giấy" }],
                selectedBranchId: "center-1",
                setSelectedBranchId: () => {},
                activeBranch: { centerId: "center-1", name: "Sân Cầu Giấy" },
                loading: false,
                isStaff: true,
              }}
            >
              <SocialSessionsAdminPage />
            </BranchContext.Provider>
          </SessionContext.Provider>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("Xé vé Tối T6")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Check-in & Thu tiền/i }),
    );

    expect(await screen.findByText(/1 bùng kèo/i)).toBeInTheDocument();

    const modalCheckInButtons = screen.getAllByRole("button", {
      name: /Check-in & Thu tiền/i,
    });
    fireEvent.click(modalCheckInButtons[modalCheckInButtons.length - 1]);

    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url ===
            "/api/booking/social-sessions/sess-admin-1/participants/part-1/check-in",
        ),
      ).toBe(true),
    );
  });
});
