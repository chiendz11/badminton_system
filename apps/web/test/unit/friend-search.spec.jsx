import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import http from "../../src/shared/api/http.js";
import { SessionProvider } from "../../src/shared/session/SessionContext.jsx";
import DirectorySync, { resetDirectorySyncForTests } from "../../src/features/social/ui/DirectorySync.jsx";

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => {
    const socket = {
      connected: false,
      on: () => socket,
      emit: () => socket,
      connect: vi.fn(),
      disconnect: vi.fn(),
      removeAllListeners: vi.fn(),
    };
    return socket;
  }),
}));

const { default: Messages } = await import("../../src/features/social/pages/Messages.jsx");

const ME = "me-1";
const CONV_ID = "66666666-6666-4666-8666-666666666666";
const FS = {
  requested: "77777777-7777-4777-8777-000000000001",
  incoming: "77777777-7777-4777-8777-000000000002",
  friends: "77777777-7777-4777-8777-000000000003",
  created: "77777777-7777-4777-8777-000000000004",
};
const RESULTS = [
  { userId: "u-none", displayName: "Nguyễn Văn An", friendStatus: "NONE" },
  { userId: "u-requested", displayName: "Nguyễn Thị Bình", friendStatus: "REQUESTED", friendshipId: FS.requested },
  { userId: "u-incoming", displayName: "Nguyễn Cường", friendStatus: "INCOMING", friendshipId: FS.incoming },
  { userId: "u-friend", displayName: "Nguyễn Dũng", friendStatus: "FRIENDS", friendshipId: FS.friends },
];

let requests;
let searchReply;
let friendshipReply;
const reply = (config, data, status = 200) => {
  if (status >= 400) {
    const error = new Error("Request failed with status " + status);
    error.response = { status, data, config, headers: {} };
    error.config = config;
    throw error;
  }
  return { status, statusText: "OK", headers: {}, config, data };
};

beforeEach(() => {
  requests = [];
  searchReply = (config) => reply(config, { items: RESULTS });
  friendshipReply = (config) =>
    reply(config, { id: FS.created, requesterUserId: ME, targetUserId: "u-none", status: "PENDING" }, 201);
  window.__BADMINTON_SESSION__ = { accessToken: "token-1" };
  sessionStorage.clear();
  resetDirectorySyncForTests();
  http.defaults.adapter = async (config) => {
    requests.push(config);
    const route = `${config.method.toUpperCase()} ${config.url}`;
    switch (route) {
      case "GET /api/social/users/search":
        return searchReply(config);
      case "GET /api/social/conversations":
      case "GET /api/social/friendships":
        return reply(config, { items: [], nextCursor: null });
      case "POST /api/social/friendships":
        return friendshipReply(config);
      case `PUT /api/social/friendships/${FS.incoming}/decline`:
      case `DELETE /api/social/friendships/${FS.requested}`:
      case `DELETE /api/social/friendships/${FS.created}`:
        return reply(config, null, 204);
      case `PUT /api/social/friendships/${FS.incoming}/accept`:
        return reply(config, { id: FS.incoming, requesterUserId: "u-incoming", targetUserId: ME, status: "ACCEPTED" });
      case "POST /api/social/conversations":
        return reply(
          config,
          { id: CONV_ID, type: "PRIVATE", memberUserIds: [ME, "u-friend"], writeAllowed: true, updatedAt: new Date().toISOString() },
          201,
        );
      case `GET /api/social/conversations/${CONV_ID}/messages`:
        return reply(config, { items: [], nextCursor: null });
      case "PUT /api/social/directory/me":
        return reply(config, null, 204);
      default:
        return reply(config, { unreadCount: 0, urgentUnreadCount: 0 });
    }
  };
});
afterEach(() => {
  delete window.__BADMINTON_SESSION__;
});

function renderMessages() {
  render(
    <MemoryRouter initialEntries={["/messages"]}>
      <SessionProvider session={{ profile: { userId: ME, name: "Tôi" } }}>
        <Routes>
          <Route path="/messages" element={<Messages />} />
          <Route path="/messages/:conversationId" element={<Messages />} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

const searches = () => requests.filter((r) => r.url === "/api/social/users/search");
const type = (value) => fireEvent.change(screen.getByLabelText("Tìm bạn bè"), { target: { value } });
const results = () => screen.getByRole("list", { name: "Kết quả tìm bạn bè" });
const row = (name) => within(results()).getByText(name).closest("li");

async function searchFor(value = "nguyen") {
  type(value);
  await screen.findByText("Nguyễn Văn An");
}

describe("Tìm bạn bè on /messages", () => {
  it("waits for 2 characters and debounces typing into one search request", async () => {
    renderMessages();
    type("n");
    expect(screen.getByText("Nhập ít nhất 2 ký tự để tìm.")).toBeInTheDocument();
    type("ng");
    type("ngu");
    type("nguyen ");
    await screen.findByText("Nguyễn Văn An");
    expect(searches()).toHaveLength(1);
    expect(searches()[0].params).toEqual({ q: "nguyen", limit: 10 });
    expect(searches()[0].headers.Authorization).toBe("Bearer token-1");
  });

  it("shows one action per friendStatus", async () => {
    renderMessages();
    await searchFor();
    expect(within(row("Nguyễn Văn An")).getByRole("button", { name: "Kết bạn" })).toBeEnabled();
    // A sent request can be withdrawn from here; an incoming one accepted or declined.
    expect(within(row("Nguyễn Thị Bình")).getByRole("button", { name: "Đã gửi lời mời" })).toBeEnabled();
    expect(within(row("Nguyễn Cường")).getByRole("button", { name: "Chấp nhận" })).toBeEnabled();
    expect(within(row("Nguyễn Cường")).getByRole("button", { name: "Từ chối" })).toBeEnabled();
    expect(within(row("Nguyễn Dũng")).getByRole("button", { name: "Nhắn tin" })).toBeEnabled();
  });

  it("Kết bạn posts the friendship with an Idempotency-Key and turns into Đã gửi lời mời", async () => {
    renderMessages();
    await searchFor();
    fireEvent.click(within(row("Nguyễn Văn An")).getByRole("button", { name: "Kết bạn" }));
    await waitFor(() =>
      expect(within(row("Nguyễn Văn An")).getByRole("button", { name: "Đã gửi lời mời" })).toBeEnabled(),
    );
    const post = requests.find((r) => r.method === "post" && r.url === "/api/social/friendships");
    expect(JSON.parse(post.data)).toEqual({ targetUserId: "u-none" });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    // The friends panel counts it under "Đã gửi".
    expect(screen.getByRole("tab", { name: /Đã gửi/ })).toHaveTextContent("Đã gửi 1");
  });

  it("Đã gửi lời mời is clickable and withdraws the request (DELETE with Idempotency-Key)", async () => {
    renderMessages();
    await searchFor();
    fireEvent.click(within(row("Nguyễn Thị Bình")).getByRole("button", { name: "Đã gửi lời mời" }));
    expect(await within(row("Nguyễn Thị Bình")).findByRole("button", { name: "Kết bạn" })).toBeEnabled();
    const del = requests.find((r) => r.method === "delete" && r.url === `/api/social/friendships/${FS.requested}`);
    expect(del.headers["Idempotency-Key"]).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(del.data ?? null).toBeNull();
  });

  it("Từ chối declines an incoming request and the row goes back to Kết bạn", async () => {
    renderMessages();
    await searchFor();
    fireEvent.click(within(row("Nguyễn Cường")).getByRole("button", { name: "Từ chối" }));
    expect(await within(row("Nguyễn Cường")).findByRole("button", { name: "Kết bạn" })).toBeEnabled();
    const put = requests.find((r) => r.method === "put" && r.url === `/api/social/friendships/${FS.incoming}/decline`);
    expect(put.headers["Idempotency-Key"]).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
  });

  it("an existing pending request from the other side (409) becomes Chấp nhận", async () => {
    friendshipReply = (config) =>
      reply(
        config,
        {
          code: "FRIENDSHIP_EXISTS",
          message: "Hai người đã có quan hệ bạn bè hoặc lời mời đang chờ",
          requestId: "r",
          details: { friendshipId: FS.created, status: "PENDING" },
        },
        409,
      );
    renderMessages();
    await searchFor();
    fireEvent.click(within(row("Nguyễn Văn An")).getByRole("button", { name: "Kết bạn" }));
    expect(await within(row("Nguyễn Văn An")).findByRole("button", { name: "Chấp nhận" })).toBeEnabled();
  });

  it("Chấp nhận accepts, then the new friend is listed by display name", async () => {
    renderMessages();
    await searchFor();
    fireEvent.click(within(row("Nguyễn Cường")).getByRole("button", { name: "Chấp nhận" }));
    expect(await within(row("Nguyễn Cường")).findByRole("button", { name: "Nhắn tin" })).toBeEnabled();
    expect(requests.some((r) => r.method === "put" && r.url === `/api/social/friendships/${FS.incoming}/accept`)).toBe(true);
    const friends = screen.getByRole("tabpanel", { name: "Bạn bè" });
    expect(within(friends).getByText("Nguyễn Cường")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: /Bạn bè/ })).toHaveTextContent("Bạn bè 1");
  });

  it("Nhắn tin opens the PRIVATE room with an Idempotency-Key and navigates to it", async () => {
    renderMessages();
    await searchFor();
    fireEvent.click(within(row("Nguyễn Dũng")).getByRole("button", { name: "Nhắn tin" }));
    await waitFor(() =>
      expect(requests.some((r) => r.url === `/api/social/conversations/${CONV_ID}/messages`)).toBe(true),
    );
    const post = requests.find((r) => r.method === "post" && r.url === "/api/social/conversations");
    expect(JSON.parse(post.data)).toEqual({ type: "PRIVATE", peerUserId: "u-friend" });
    expect(post.headers["Idempotency-Key"]).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    // The conversation is labelled with the name learned from the search.
    expect((await screen.findAllByText("Nguyễn Dũng")).length).toBeGreaterThan(1);
  });

  it("explains when search is down (503) and when nothing matches", async () => {
    searchReply = (config) =>
      reply(config, { code: "DIRECTORY_UNAVAILABLE", message: "x", requestId: "r" }, 503);
    renderMessages();
    type("nguyen");
    expect(await screen.findByText("Tìm kiếm đang tạm thời gián đoạn, vui lòng thử lại sau.")).toBeInTheDocument();
    searchReply = (config) => reply(config, { items: [] });
    type("zzz");
    expect(await screen.findByText("Không tìm thấy ai tên “zzz”.")).toBeInTheDocument();
  });
});

describe("DirectorySync", () => {
  function renderSync(session = { profile: { userId: ME, name: "Tôi" } }) {
    return render(
      <SessionProvider session={session}>
        <DirectorySync />
      </SessionProvider>,
    );
  }
  const puts = () => requests.filter((r) => r.method === "put" && r.url === "/api/social/directory/me");

  it("indexes the signed-in user once per session, with no body", async () => {
    const first = renderSync();
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0].data).toBeUndefined();
    expect(puts()[0].headers.Authorization).toBe("Bearer token-1");
    first.unmount();
    resetDirectorySyncForTests(); // new page load in the same browser session
    renderSync();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(puts()).toHaveLength(1);
  });

  it("does nothing without a signed-in user and retries after a failure", async () => {
    renderSync({ profile: null });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(puts()).toHaveLength(0);

    const ok = http.defaults.adapter;
    http.defaults.adapter = async (config) => {
      if (config.url === "/api/social/directory/me") {
        requests.push(config);
        return reply(config, { code: "DIRECTORY_UNAVAILABLE", message: "x", requestId: "r" }, 503);
      }
      return ok(config);
    };
    const failed = renderSync();
    await waitFor(() => expect(puts()).toHaveLength(1));
    failed.unmount();
    http.defaults.adapter = ok;
    renderSync();
    await waitFor(() => expect(puts()).toHaveLength(2));
  });
});
