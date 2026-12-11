import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";
import SocialSessionsPage from "../../src/features/social-sessions/pages/SocialSessionsPage";
import { conversationLabel } from "../../src/features/social/ui/conversationLabel.js";

const mockNavigate = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual<typeof import("react-router-dom")>(
    "react-router-dom",
  );
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

const originalAdapter = http.defaults.adapter;

afterEach(() => {
  http.defaults.adapter = originalAdapter;
  mockNavigate.mockReset();
});

function makeClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
}

const sampleSession = {
  id: "sess-1",
  hostType: "CENTER" as const,
  hostUserId: "mgr-1",
  hostDisplayName: "Sân Cầu Giấy",
  hostReputation: {
    userId: "mgr-1",
    completedCount: 5,
    checkedInCount: 5,
    noShowCount: 0,
    lateCancelCount: 0,
    hostedCompletedCount: 12,
  },
  centerId: "center-1",
  centerName: "Sân Cầu Giấy",
  centerAddress: "Hà Nội",
  courtNames: ["Sân 1", "Sân 2"],
  startsAt: "2030-06-16T12:00:00.000Z",
  endsAt: "2030-06-16T14:00:00.000Z",
  title: "Xé vé Tối Thứ 7 - Sân Cầu Giấy",
  skillLevel: "INTERMEDIATE",
  maxPlayers: 8,
  reservedSpots: 3,
  availableSpots: 5,
  feeMale: 80000,
  feeFemale: 60000,
  paymentMode: "PREPAID_QR" as const,
  freeCancelBeforeHours: 6,
  status: "OPEN" as const,
  participantCount: 2,
  myParticipant: null,
  createdAt: "2030-06-15T05:00:00.000Z",
};

describe("Wave 3A Web UI: Flow 12 SocialSession & Group Chat Label", () => {
  it("lists sessions, lets player join, and opens group chat room", async () => {
    let joined = false;
    http.defaults.adapter = async (config) => {
      if (config.url === "/api/booking/social-sessions" && config.method === "get") {
        return {
          data: { items: [sampleSession] },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/booking/social-sessions/sess-1" && config.method === "get") {
        return {
          data: {
            ...sampleSession,
            description: "Giao lưu vui vẻ",
            courtBlockIds: [],
            bookingId: null,
            canManage: false,
            myParticipant: joined
              ? {
                  id: "part-1",
                  status: "PENDING_PAYMENT",
                  paymentStatus: "UNPAID",
                  spotsCount: 1,
                  totalFee: 80000,
                  paymentExpiresAt: "2030-06-15T05:15:00.000Z",
                }
              : null,
            paymentQr: joined
              ? {
                  bankCode: "VCB",
                  accountNumber: "0123456789",
                  accountName: "SAN CAU GIAY",
                  imageUrl: null,
                }
              : null,
            participants: [],
          },
          status: 200,
          statusText: "OK",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/booking/social-sessions/sess-1/join") {
        joined = true;
        return {
          data: { ...sampleSession },
          status: 201,
          statusText: "Created",
          headers: {},
          config,
        };
      }
      if (config.url === "/api/social/conversations") {
        return {
          data: { id: "conv-group-1" },
          status: 201,
          statusText: "Created",
          headers: {},
          config,
        };
      }
      return { data: {}, status: 200, statusText: "OK", headers: {}, config };
    };

    render(
      <MemoryRouter>
        <QueryClientProvider client={makeClient()}>
          <SessionContext.Provider
            value={{ user: { userId: "player-2", name: "Minh" } } as never}
          >
            <SocialSessionsPage />
          </SessionContext.Provider>
        </QueryClientProvider>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText("Xé vé Tối Thứ 7 - Sân Cầu Giấy"),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /Xem chi tiết & Tham gia/i }),
    );

    fireEvent.click(
      await screen.findByRole("button", { name: /Xác nhận tham gia/i }),
    );

    const chatBtn = await screen.findByRole("button", {
      name: /Mở phòng chat nhóm/i,
    });
    fireEvent.click(chatBtn);

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith("/messages/conv-group-1"),
    );
  });

  it("formats SOCIAL_SESSION conversation label with title and member count", () => {
    const label = conversationLabel(
      {
        id: "conv-1",
        type: "SOCIAL_SESSION",
        contextId: "sess-1",
        title: "Kèo T7 Sân 1",
        memberUserIds: ["u1", "u2", "u3"],
      },
      "u1",
    );
    expect(label).toEqual({
      title: "Kèo T7 Sân 1",
      subtitle: "Nhóm giao lưu · 3 thành viên",
    });
  });
});
