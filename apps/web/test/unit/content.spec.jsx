import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/features/content/api/content.api.js", async (importOriginal) => ({
  ...(await importOriginal()),
  listPublishedNews: vi.fn(),
  listCenterReviews: vi.fn(),
  createReview: vi.fn(),
  reportReview: vi.fn(),
}));
vi.mock("../../src/features/booking/api/booking_service/rest/user.api.js", () => ({
  getBookingHistory: vi.fn(),
}));

import * as api from "../../src/features/content/api/content.api.js";
import { getBookingHistory } from "../../src/features/booking/api/booking_service/rest/user.api.js";
import NewsSection from "../../src/features/content/ui/NewsSection.jsx";
import CenterReviews from "../../src/features/content/ui/CenterReviews.jsx";
import { SessionProvider } from "../../src/shared/session/SessionContext.jsx";

const CENTER = "11111111-1111-4111-8111-111111111111";
const BOOKING = "22222222-2222-4222-8222-222222222222";
const review = (over = {}) => ({
  id: "33333333-3333-4333-8333-333333333333",
  bookingId: BOOKING,
  centerId: CENTER,
  userId: "other-user",
  stars: 4,
  comment: "Sân sạch sẽ",
  status: "PUBLISHED",
  createdAt: "2030-01-05T10:00:00.000Z",
  ...over,
});
const page = (items, extra = {}) => ({
  items,
  nextCursor: null,
  averageRating: items.length ? 4 : null,
  reviewCount: items.length,
  ...extra,
});
function renderReviews(profile) {
  return render(
    <MemoryRouter>
      <SessionProvider session={{ profile }}>
        <CenterReviews centerId={CENTER} />
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  getBookingHistory.mockResolvedValue({ bookingHistory: [] });
});

describe("NewsSection (Trang chủ)", () => {
  it("hiển thị tin đã duyệt và chỉ cho phép liên kết http(s)", async () => {
    api.listPublishedNews.mockResolvedValue({
      items: [
        { id: "1", title: "Giải giao lưu CLB", summary: "Giải đôi", body: "Thể lệ chi tiết", category: "Giải đấu",
          sourceUrl: "https://example.com/giai", publishedAt: "2030-01-02T00:00:00Z", createdAt: "2030-01-01T00:00:00Z" },
        { id: "2", title: "Tin độc hại", summary: "x", body: "", sourceUrl: "javascript:alert(1)",
          createdAt: "2030-01-01T00:00:00Z" },
      ],
      nextCursor: null,
    });
    render(<NewsSection />);
    expect(await screen.findByRole("heading", { name: "Tin Tức & Sự Kiện" })).toBeInTheDocument();
    expect(screen.getByText("Giải giao lưu CLB")).toBeInTheDocument();
    expect(screen.getByText("Giải đấu")).toBeInTheDocument();
    const links = screen.getAllByRole("link", { name: "Nguồn tin" });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "https://example.com/giai");
    expect(links[0]).toHaveAttribute("rel", expect.stringContaining("noopener"));
    expect(api.listPublishedNews).toHaveBeenCalledWith({ limit: 6 });
  });

  it("ẩn cả mục khi chưa có tin hoặc khi API lỗi (không làm hỏng Trang chủ)", async () => {
    api.listPublishedNews.mockResolvedValue({ items: [], nextCursor: null });
    const { container, rerender } = render(<NewsSection />);
    await waitFor(() => expect(api.listPublishedNews).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
    api.listPublishedNews.mockRejectedValue(new Error("network"));
    rerender(<NewsSection limit={3} />);
    await waitFor(() => expect(api.listPublishedNews).toHaveBeenCalledTimes(2));
    expect(container).toBeEmptyDOMElement();
  });
});

describe("CenterReviews (chi tiết trung tâm)", () => {
  it("khách chưa đăng nhập xem được đánh giá, phản hồi chủ sân và điểm trung bình", async () => {
    api.listCenterReviews.mockResolvedValue(
      page(
        [
          review({ managerReply: "Cảm ơn bạn đã ghé sân!" }),
          review({ id: "44444444-4444-4444-8444-444444444444", stars: 5 }),
        ],
        { averageRating: 4.5 },
      ),
    );
    renderReviews(null);
    expect(await screen.findByText("4.5")).toBeInTheDocument();
    expect(screen.getByText("2 đánh giá")).toBeInTheDocument();
    expect(screen.getAllByText("Sân sạch sẽ")).toHaveLength(2);
    expect(screen.getByText(/Cảm ơn bạn đã ghé sân!/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Viết đánh giá" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Báo cáo" })).not.toBeInTheDocument();
    expect(api.listCenterReviews).toHaveBeenCalledWith(CENTER, { limit: 5 });
  });

  it("không hiển thị khối đánh giá nếu id trung tâm không phải UUID", () => {
    const { container } = render(
      <MemoryRouter><SessionProvider session={{ profile: null }}><CenterReviews centerId="507f1f77bcf86cd799439011" /></SessionProvider></MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
    expect(api.listCenterReviews).not.toHaveBeenCalled();
  });

  it("user có booking xác nhận gửi đánh giá bằng đúng bookingId và Idempotency-Key ổn định", async () => {
    api.listCenterReviews.mockResolvedValue(page([]));
    getBookingHistory.mockResolvedValue({ bookingHistory: [{ bookingId: BOOKING, centerId: CENTER, status: "completed", paymentStatus: "PAID", date: "2030-01-04" }] });
    api.createReview.mockResolvedValue(review({ userId: "me" }));
    renderReviews({ userId: "me", name: "Tôi", role: "user" });

    const form = await screen.findByRole("form", { name: "Viết đánh giá" });
    expect(getBookingHistory).toHaveBeenCalledWith("me", { page: 1, limit: 50, centerId: CENTER });
    fireEvent.change(within(form).getByLabelText("Số sao"), { target: { value: "3" } });
    fireEvent.change(within(form).getByLabelText("Nhận xét"), { target: { value: "Ổn" } });
    fireEvent.click(within(form).getByRole("button", { name: "Gửi đánh giá" }));

    await waitFor(() => expect(api.createReview).toHaveBeenCalledTimes(1));
    const [centerId, payload, key] = api.createReview.mock.calls[0];
    expect(centerId).toBe(CENTER);
    expect(payload).toEqual({ bookingId: BOOKING, stars: 3, comment: "Ổn" });
    expect(key).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(await screen.findByText("Cảm ơn bạn đã đánh giá!")).toBeInTheDocument();
    expect(api.listCenterReviews).toHaveBeenCalledTimes(2); // tải lại sau khi gửi
  });

  it("báo lỗi tiếng Việt khi bị từ chối (409 đã đánh giá) và giữ nguyên form", async () => {
    api.listCenterReviews.mockResolvedValue(page([]));
    getBookingHistory.mockResolvedValue({ bookingHistory: [{ bookingId: BOOKING, centerId: CENTER, status: "completed", paymentStatus: "PAID" }] });
    api.createReview.mockRejectedValue({ response: { status: 409, data: { message: "Bạn đã đánh giá trung tâm này rồi" } } });
    renderReviews({ userId: "me", name: "Tôi", role: "user" });
    fireEvent.click(await screen.findByRole("button", { name: "Gửi đánh giá" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Bạn đã đánh giá trung tâm này rồi");
    expect(screen.getByRole("form", { name: "Viết đánh giá" })).toBeInTheDocument();
  });

  it("ẩn booking đã được đánh giá (mỗi booking một đánh giá); hết booking thì báo đã đánh giá hết", async () => {
    const B2 = "55555555-5555-4555-8555-555555555555";
    api.listCenterReviews.mockResolvedValue(page([review({ id: "mine-1", userId: "me", bookingId: BOOKING })]));
    getBookingHistory.mockResolvedValue({
      bookingHistory: [
        { bookingId: BOOKING, centerId: CENTER, status: "completed", paymentStatus: "PAID" },
        { bookingId: B2, centerId: CENTER, status: "checked_in", paymentStatus: "PAID" },
      ],
    });
    const { unmount } = renderReviews({ userId: "me", name: "Tôi", role: "user" });
    const form = await screen.findByRole("form", { name: "Viết đánh giá" });
    const options = within(form).getByLabelText("Lượt đặt sân").querySelectorAll("option");
    expect([...options].map((o) => o.value)).toEqual([B2]); // BOOKING đã đánh giá nên không còn trong danh sách
    unmount();

    getBookingHistory.mockResolvedValue({ bookingHistory: [{ bookingId: BOOKING, centerId: CENTER, status: "completed", paymentStatus: "PAID" }] });
    renderReviews({ userId: "me", name: "Tôi", role: "user" });
    expect(await screen.findByText(/đã đánh giá tất cả các lượt đặt sân/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Viết đánh giá" })).not.toBeInTheDocument();
  });

  it("user chưa có booking xác nhận thấy hướng dẫn thay vì form", async () => {
    api.listCenterReviews.mockResolvedValue(page([]));
    renderReviews({ userId: "me", name: "Tôi", role: "user" });
    expect(await screen.findByText(/cần có lượt đặt sân đã xác nhận/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Viết đánh giá" })).not.toBeInTheDocument();
  });

  it("không cho tự báo cáo đánh giá của mình; báo cáo review người khác với lý do đã chọn", async () => {
    api.listCenterReviews.mockResolvedValue(page([
      review({ id: "mine-1", userId: "me", comment: "Của tôi" }),
      review({ id: "other-1", userId: "other-user", comment: "Spam quảng cáo" }),
    ]));
    api.reportReview.mockResolvedValue({ reportId: "r1", status: "PENDING" });
    renderReviews({ userId: "me", name: "Tôi", role: "user" });
    await screen.findByText("Spam quảng cáo");
    const buttons = screen.getAllByRole("button", { name: "Báo cáo" });
    expect(buttons).toHaveLength(1); // chỉ review của người khác
    fireEvent.click(buttons[0]);
    fireEvent.change(screen.getByLabelText("Lý do"), { target: { value: "OFFENSIVE" } });
    fireEvent.change(screen.getByLabelText(/Chi tiết/), { target: { value: "  Lời lẽ xúc phạm  " } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi báo cáo" }));
    await waitFor(() => expect(api.reportReview).toHaveBeenCalledTimes(1));
    expect(api.reportReview.mock.calls[0][0]).toBe("other-1");
    expect(api.reportReview.mock.calls[0][1]).toEqual({ reason: "OFFENSIVE", details: "  Lời lẽ xúc phạm  " });
    expect(await screen.findByText(/Đã gửi báo cáo/)).toBeInTheDocument();
  });

  it("phân trang: 'Xem thêm' nối thêm đánh giá bằng cursor", async () => {
    api.listCenterReviews
      .mockResolvedValueOnce(page([review({ id: "a", comment: "Trang 1" })], { nextCursor: "CUR1", reviewCount: 2 }))
      .mockResolvedValueOnce(page([review({ id: "b", comment: "Trang 2" })], { reviewCount: 2 }));
    renderReviews(null);
    fireEvent.click(await screen.findByRole("button", { name: "Xem thêm đánh giá" }));
    expect(await screen.findByText("Trang 2")).toBeInTheDocument();
    expect(screen.getByText("Trang 1")).toBeInTheDocument();
    expect(api.listCenterReviews).toHaveBeenLastCalledWith(CENTER, { limit: 5, cursor: "CUR1" });
    expect(screen.queryByRole("button", { name: "Xem thêm đánh giá" })).not.toBeInTheDocument();
  });
});

describe("content.api helpers", () => {
  it("describeContentError & safeExternalUrl & newIdempotencyKey", async () => {
    const real = await vi.importActual("../../src/features/content/api/content.api.js");
    expect(real.describeContentError({ response: { status: 401 } })).toMatch(/đăng nhập/);
    expect(real.describeContentError({ response: { status: 503 } })).toMatch(/bận/);
    expect(real.describeContentError({ response: { status: 400, data: { message: ["a", "b"] } } })).toBe("a; b");
    expect(real.describeContentError({}, "mặc định")).toBe("mặc định");
    expect(real.safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(real.safeExternalUrl("https://ok.vn")).toBe("https://ok.vn");
    expect(real.newIdempotencyKey()).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(real.newIdempotencyKey()).not.toBe(real.newIdempotencyKey());
  });
});
