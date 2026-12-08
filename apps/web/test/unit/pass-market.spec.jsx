import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import PassMarket from "../../src/features/pass/pages/PassMarket.jsx";
import { SessionProvider } from "../../src/shared/session/SessionContext.jsx";
import http from "../../src/shared/api/http.js";

const POST_ID = "11111111-1111-4111-8111-111111111111";
const OWN_POST_ID = "22222222-2222-4222-8222-222222222222";
const future = new Date(Date.now() + 86_400_000).toISOString();

const snapshot = (centerName) => ({
  centerId: "33333333-3333-4333-8333-333333333333",
  centerName,
  date: "2030-01-07",
  selections: [
    {
      courtId: "44444444-4444-4444-8444-444444444444",
      courtName: "Sân 1",
      slots: [1020, 1080],
      price: 200000,
    },
  ],
  originalPrice: 200000,
  currency: "VND",
});

const passPost = (overrides) => ({
  id: POST_ID,
  bookingId: "55555555-5555-4555-8555-555555555555",
  sellerUserId: "seller-1",
  resalePrice: 160000,
  currency: "VND",
  status: "ACTIVE",
  expiresAt: future,
  version: 1,
  bookingSnapshot: snapshot("Cầu Giấy"),
  interestCount: 0,
  viewerInterested: false,
  createdAt: new Date().toISOString(),
  ...overrides,
});

let requests;
let routes;
const ok = (config, data, status = 200) => ({ status, statusText: "OK", headers: {}, config, data });

beforeEach(() => {
  requests = [];
  routes = {};
  localStorage.clear();
  window.__BADMINTON_SESSION__ = { accessToken: "token-1" };
  http.defaults.adapter = async (config) => {
    requests.push(config);
    const key = `${config.method.toUpperCase()} ${config.url}`;
    if (config.url === "/graphql") return ok(config, { data: { centers: [] } });
    if (config.url === "/api/notifications/unread-count")
      return ok(config, { unreadCount: 0, urgentUnreadCount: 0 });
    const handler = routes[key];
    if (!handler) throw { response: { status: 404, data: { message: `no route ${key}` } }, config };
    return ok(config, ...[].concat(handler(config)));
  };
});

afterEach(() => {
  delete window.__BADMINTON_SESSION__;
});

function renderMarket(url, userId) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <SessionProvider session={{ profile: { userId, name: "Người dùng" } }}>
        <Routes>
          <Route path="/pass-market" element={<PassMarket />} />
          <Route path="/messages/:conversationId" element={<h1>Phòng chat mở</h1>} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

describe("Chợ Pass (market tab)", () => {
  it("renders active posts with snapshot, prices and discount, and toggles interest", async () => {
    routes["GET /api/booking/pass-posts"] = () => ({
      items: [passPost(), passPost({ id: OWN_POST_ID, sellerUserId: "buyer-1", bookingSnapshot: snapshot("Long Biên") })],
      nextCursor: null,
    });
    routes[`PUT /api/booking/pass-posts/${POST_ID}/interest`] = () => [null, 204];
    routes[`DELETE /api/booking/pass-posts/${POST_ID}/interest`] = () => [null, 204];

    renderMarket("/pass-market", "buyer-1");

    const card = await screen.findByRole("article", { name: /Cầu Giấy/ });
    expect(within(card).getByText("-20%")).toBeInTheDocument();
    expect(within(card).getByText(/17:00–19:00/)).toBeInTheDocument();
    expect(within(card).getByText(/160\.000/)).toBeInTheDocument();
    const list = requests.find((r) => r.url === "/api/booking/pass-posts");
    expect(list.params.mine).toBeUndefined();

    // The seller sees no interest/message buttons on their own post.
    const own = screen.getByRole("article", { name: /Long Biên/ });
    expect(within(own).queryByRole("button", { name: /Quan tâm/ })).not.toBeInTheDocument();
    expect(within(own).queryByRole("button", { name: /Nhắn tin/ })).not.toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: "Quan tâm" }));
    expect(await within(card).findByRole("button", { name: "Bỏ quan tâm" })).toBeInTheDocument();
    expect(within(card).getByText("1 người quan tâm")).toBeInTheDocument();

    fireEvent.click(within(card).getByRole("button", { name: "Bỏ quan tâm" }));
    expect(await within(card).findByRole("button", { name: "Quan tâm" })).toBeInTheDocument();
    expect(requests.map((r) => `${r.method.toUpperCase()} ${r.url}`)).toEqual(
      expect.arrayContaining([
        `PUT /api/booking/pass-posts/${POST_ID}/interest`,
        `DELETE /api/booking/pass-posts/${POST_ID}/interest`,
      ]),
    );
  });

  it("opens the PASS_BOOKING conversation with an Idempotency-Key and navigates to it", async () => {
    routes["GET /api/booking/pass-posts"] = () => ({ items: [passPost()], nextCursor: null });
    routes["POST /api/social/conversations"] = () => [
      {
        id: "66666666-6666-4666-8666-666666666666",
        type: "PASS_BOOKING",
        contextId: POST_ID,
        memberUserIds: ["seller-1", "buyer-1"],
        writeAllowed: true,
        updatedAt: new Date().toISOString(),
      },
      201,
    ];
    renderMarket("/pass-market", "buyer-1");
    fireEvent.click(await screen.findByRole("button", { name: /Nhắn tin/ }));
    expect(await screen.findByRole("heading", { name: "Phòng chat mở" })).toBeInTheDocument();
    const create = requests.find((r) => r.url === "/api/social/conversations");
    expect(JSON.parse(create.data)).toEqual({ type: "PASS_BOOKING", postId: POST_ID });
    expect(create.headers["Idempotency-Key"]).toMatch(/.{8,}/);
  });

  it("shows an error state instead of crashing when the API is down", async () => {
    routes["GET /api/booking/pass-posts"] = (config) => {
      throw { response: { status: 503, data: {} }, config };
    };
    renderMarket("/pass-market", "buyer-1");
    expect(await screen.findByRole("alert")).toHaveTextContent(/không sẵn sàng/);
    expect(screen.getByRole("button", { name: "Thử lại" })).toBeInTheDocument();
  });

  it("highlights the post from a notification deep link", async () => {
    routes["GET /api/booking/pass-posts"] = () => ({ items: [], nextCursor: null });
    routes[`GET /api/booking/pass-posts/${POST_ID}`] = () => passPost({ status: "SOLD" });
    renderMarket(`/pass-market?postId=${POST_ID}`, "buyer-1");
    expect(await screen.findByRole("heading", { name: "Tin pass" })).toBeInTheDocument();
    expect(screen.queryByText(/nhắc đến trong thông báo/)).not.toBeInTheDocument();
    expect(screen.getByRole("article", { name: /Cầu Giấy/ })).toHaveTextContent("ĐÃ BÁN");
  });

  it.each([
    [400, "Validation failed (uuid  is expected)"],
    [404, "Không tìm thấy bài pass"],
  ])("a deep link to an unknown post (%i) says so in Vietnamese", async (status, message) => {
    routes["GET /api/booking/pass-posts"] = () => ({ items: [], nextCursor: null });
    routes["GET /api/booking/pass-posts/not-a-uuid"] = (config) => {
      throw { response: { status, data: { statusCode: status, message } }, config };
    };
    renderMarket("/pass-market?postId=not-a-uuid", "buyer-1");
    expect(await screen.findByText("Không tìm thấy tin pass.")).toBeInTheDocument();
    expect(screen.queryByText(/Validation failed/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Tin pass" })).not.toBeInTheDocument();
  });
});

describe("Chợ Pass (my posts tab)", () => {
  it("transfers to an interested user and updates the card without reloading", async () => {
    routes["GET /api/booking/pass-posts"] = () => ({
      items: [passPost({ sellerUserId: "seller-1", interestCount: 1 })],
      nextCursor: null,
    });
    routes[`GET /api/booking/pass-posts/${POST_ID}/interests`] = () => ({
      items: [{ userId: "buyer-9", displayName: "Trần B", createdAt: new Date().toISOString() }],
      nextCursor: null,
    });
    routes[`POST /api/booking/pass-posts/${POST_ID}/transfer`] = () => ({
      transferId: "77777777-7777-4777-8777-777777777777",
      postId: POST_ID,
      bookingId: "55555555-5555-4555-8555-555555555555",
      fromUserId: "seller-1",
      toUserId: "buyer-9",
      transferredAt: new Date().toISOString(),
      postStatus: "SOLD",
    });

    renderMarket("/pass-market?tab=mine", "seller-1");
    const card = await screen.findByRole("article", { name: /Cầu Giấy/ });
    expect(within(card).getByText("ĐANG BÁN")).toBeInTheDocument();
    expect(requests.find((r) => r.url === "/api/booking/pass-posts").params.mine).toBe("true");

    fireEvent.click(within(card).getByRole("button", { name: "Người quan tâm (1)" }));
    fireEvent.click(await screen.findByRole("button", { name: /Trần B/ }));
    expect(screen.getByRole("heading", { name: "Xác nhận chuyển sân?" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Đồng ý" }));

    expect(await screen.findByText(/Đã chuyển sân thành công cho Trần B/)).toBeInTheDocument();
    expect(within(card).getByText("ĐÃ BÁN")).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /Người quan tâm/ })).not.toBeInTheDocument();

    const transfer = requests.find((r) => r.url.endsWith("/transfer"));
    expect(JSON.parse(transfer.data)).toEqual({ receiverUserId: "buyer-9" });
    expect(transfer.headers["Idempotency-Key"]).toMatch(/.{8,}/);
    // State is updated in place: the list was fetched exactly once.
    expect(requests.filter((r) => r.url === "/api/booking/pass-posts")).toHaveLength(1);
  });

  it("asks anonymous visitors to log in for the mine tab", async () => {
    render(
      <MemoryRouter initialEntries={["/pass-market?tab=mine"]}>
        <SessionProvider session={null}>
          <PassMarket />
        </SessionProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText("Đăng nhập để xem và quản lý tin pass của bạn.")).toBeInTheDocument();
    expect(requests.some((r) => r.url === "/api/booking/pass-posts")).toBe(false);
  });
});

describe("Chợ Pass (edit my post)", () => {
  it("edits price and note of an ACTIVE post via PATCH and updates the card in place", async () => {
    routes["GET /api/booking/pass-posts"] = () => ({
      items: [passPost({ sellerUserId: "seller-1", description: "Bận việc" })],
      nextCursor: null,
    });
    routes[`PATCH /api/booking/pass-posts/${POST_ID}`] = (config) => {
      const body = JSON.parse(config.data);
      return passPost({ sellerUserId: "seller-1", version: 2, description: "Bận việc", ...body });
    };
    renderMarket("/pass-market?tab=mine", "seller-1");
    const card = await screen.findByRole("article", { name: /Cầu Giấy/ });
    fireEvent.click(within(card).getByRole("button", { name: /Sửa/ }));

    const dialog = await screen.findByRole("dialog", { name: /Sửa tin Pass Sân/ });
    const price = within(dialog).getByRole("spinbutton");
    expect(price).toHaveValue(160000);
    expect(within(dialog).getByRole("textbox")).toHaveValue("Bận việc");
    // Nothing changed yet: save disabled, and no eligibility check in edit mode.
    expect(within(dialog).getByRole("button", { name: "Lưu thay đổi" })).toBeDisabled();
    expect(requests.some((r) => r.url.endsWith("/pass-eligibility"))).toBe(false);

    fireEvent.change(price, { target: { value: "120000" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lưu thay đổi" }));

    expect(await screen.findByText("Đã cập nhật tin pass.")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(within(card).getByText(/120\.000/)).toBeInTheDocument();
    const patch = requests.find((r) => r.method === "patch");
    expect(patch.url).toBe(`/api/booking/pass-posts/${POST_ID}`);
    expect(JSON.parse(patch.data)).toEqual({ resalePrice: 120000 });
  });

  it("keeps the modal open with the server message when the post was sold meanwhile", async () => {
    routes["GET /api/booking/pass-posts"] = () => ({
      items: [passPost({ sellerUserId: "seller-1" })],
      nextCursor: null,
    });
    routes[`PATCH /api/booking/pass-posts/${POST_ID}`] = (config) => {
      throw { response: { status: 409, data: { message: "Bài pass đã chuyển nhượng, không thể sửa" } }, config };
    };
    renderMarket("/pass-market?tab=mine", "seller-1");
    const card = await screen.findByRole("article", { name: /Cầu Giấy/ });
    fireEvent.click(within(card).getByRole("button", { name: /Sửa/ }));
    const dialog = await screen.findByRole("dialog", { name: /Sửa tin Pass Sân/ });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Giảm giá" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Lưu thay đổi" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Bài pass đã chuyển nhượng");
  });

  it("offers no edit on posts that are not ACTIVE or not mine", async () => {
    routes["GET /api/booking/pass-posts"] = () => ({
      items: [passPost({ sellerUserId: "seller-1", status: "SOLD" })],
      nextCursor: null,
    });
    renderMarket("/pass-market?tab=mine", "seller-1");
    const card = await screen.findByRole("article", { name: /Cầu Giấy/ });
    expect(within(card).queryByRole("button", { name: /Sửa/ })).not.toBeInTheDocument();
  });
});
