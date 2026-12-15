import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../src/features/content/api/content.api.js", async (importOriginal) => ({
  ...(await importOriginal()),
  listNews: vi.fn(),
  createNews: vi.fn(),
  updateNews: vi.fn(),
  publishNews: vi.fn(),
  listCenterReviews: vi.fn(),
  replyReview: vi.fn(),
  reportReview: vi.fn(),
  listReviewReports: vi.fn(),
  listAllReviews: vi.fn(),
  moderateReview: vi.fn(),
}));
vi.mock("../../src/features/centers/api/center_service/graphql/center.api.js", () => ({
  getAllCentersGQL: vi.fn(),
}));

import * as api from "../../src/features/content/api/content.api.js";
import { getAllCentersGQL } from "../../src/features/centers/api/center_service/graphql/center.api.js";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";
import Dashboard from "../../src/features/dashboard/pages/Dashboard.jsx";
import NewsProposals from "../../src/features/content/pages/NewsProposals.jsx";
import ReviewReports from "../../src/features/content/pages/ReviewReports.jsx";
import NewsApprovalQueue from "../../src/features/content/pages/NewsApprovalQueue.jsx";
import ReviewModeration from "../../src/features/content/pages/ReviewModeration.jsx";

const CENTER = "11111111-1111-4111-8111-111111111111";
const as = (role) => ({ admin: { userId: `${role}-1`, role, name: "Người dùng" } });
function renderAs(role, ui) {
  return render(
    <MemoryRouter>
      <SessionContext.Provider value={as(role)}>{ui}</SessionContext.Provider>
    </MemoryRouter>,
  );
}
const news = (over = {}) => ({
  id: "n1", title: "Giải giao lưu", summary: "Tóm tắt", body: "Nội dung", status: "DRAFT",
  centerId: CENTER, authorUserId: "center_manager-1",
  createdAt: "2030-01-01T00:00:00Z", updatedAt: "2030-01-01T00:00:00Z", ...over,
});
const review = (over = {}) => ({
  id: "r1", bookingId: "b1", centerId: CENTER, userId: "u1", stars: 1, comment: "Quảng cáo cờ bạc",
  status: "PUBLISHED", createdAt: "2030-01-02T00:00:00Z", ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  window.scrollTo = vi.fn(); // jsdom chưa hỗ trợ
  getAllCentersGQL.mockResolvedValue([{ centerId: CENTER, name: "Sân Cầu Giấy" }]);
  api.listNews.mockResolvedValue({ items: [], nextCursor: null });
});

describe("Dashboard theo vai trò", () => {
  it("center_manager thấy Đề xuất sự kiện & Báo cáo đánh giá, không thấy chức năng của super_admin", () => {
    renderAs("center_manager", <Dashboard />);
    expect(screen.getByText("Đề xuất sự kiện")).toBeInTheDocument();
    expect(screen.getByText("Báo cáo đánh giá")).toBeInTheDocument();
    expect(screen.queryByText("Duyệt tin tức")).not.toBeInTheDocument();
    expect(screen.queryByText("Kiểm duyệt đánh giá")).not.toBeInTheDocument();
  });
  it("super_admin thấy Duyệt tin tức & Kiểm duyệt đánh giá, không thấy chức năng của center_manager", () => {
    renderAs("super_admin", <Dashboard />);
    expect(screen.getByText("Duyệt tin tức")).toBeInTheDocument();
    expect(screen.getByText("Kiểm duyệt đánh giá")).toBeInTheDocument();
    expect(screen.queryByText("Đề xuất sự kiện")).not.toBeInTheDocument();
    expect(screen.queryByText("Báo cáo đánh giá")).not.toBeInTheDocument();
  });
});

describe("Chặn truy cập sai vai trò", () => {
  it.each([
    ["super_admin", <NewsProposals key="a" />],
    ["super_admin", <ReviewReports key="b" />],
    ["center_manager", <NewsApprovalQueue key="c" />],
    ["center_manager", <ReviewModeration key="d" />],
  ])("%s không vào được trang không thuộc vai trò và không gọi API", (role, page) => {
    renderAs(role, page);
    expect(screen.getByRole("alert")).toHaveTextContent("không có quyền");
    expect(api.listNews).not.toHaveBeenCalled();
    expect(api.listReviewReports).not.toHaveBeenCalled();
  });
});

describe("NewsProposals (center_manager)", () => {
  it("liệt kê đề xuất của mình, hiện lý do từ chối và cho sửa & gửi lại", async () => {
    api.listNews.mockResolvedValue({
      items: [news({ id: "n2", status: "REJECTED", publicationReason: "Thiếu thông tin thể lệ" }), news({ id: "n3", status: "PUBLISHED", title: "Đã đăng" })],
      nextCursor: null,
    });
    api.updateNews.mockResolvedValue(news());
    renderAs("center_manager", <NewsProposals />);
    expect(await screen.findByText(/Thiếu thông tin thể lệ/)).toBeInTheDocument();
    expect(api.listNews).toHaveBeenCalledWith({ mine: true, limit: 20 });
    expect(screen.getAllByRole("button", { name: /Chỉnh sửa|Sửa & gửi lại/ })).toHaveLength(1); // bài đã đăng không sửa được

    fireEvent.click(screen.getByRole("button", { name: "Sửa & gửi lại" }));
    expect(screen.getByLabelText("Tiêu đề")).toHaveValue("Giải giao lưu");
    fireEvent.change(screen.getByLabelText("Nội dung chi tiết"), { target: { value: "Đã bổ sung thể lệ" } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi duyệt" }));
    await waitFor(() => expect(api.updateNews).toHaveBeenCalledTimes(1));
    const [id, payload] = api.updateNews.mock.calls[0];
    expect(id).toBe("n2");
    expect(payload).toMatchObject({ body: "Đã bổ sung thể lệ", status: "PENDING_REVIEW" });
    expect(payload).not.toHaveProperty("centerId");
    expect(await screen.findByText(/Đã gửi đề xuất/)).toBeInTheDocument();
  });

  it("tạo đề xuất mới: kiểm tra đầu vào rồi gửi đúng centerId/status", async () => {
    api.createNews.mockResolvedValue(news({ status: "PENDING_REVIEW" }));
    renderAs("center_manager", <NewsProposals />);
    await waitFor(() => expect(screen.getByLabelText("Trung tâm")).toHaveValue(CENTER)); // 1 sân => tự chọn

    fireEvent.click(screen.getByRole("button", { name: "Gửi duyệt" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("nhập tiêu đề");
    expect(api.createNews).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Tiêu đề"), { target: { value: "Giải mùa hè" } });
    fireEvent.change(screen.getByLabelText("Tóm tắt"), { target: { value: "Giải đôi nam nữ" } });
    fireEvent.change(screen.getByLabelText("Nội dung chi tiết"), { target: { value: "Thể lệ" } });
    fireEvent.change(screen.getByLabelText("Liên kết nguồn"), { target: { value: "javascript:alert(1)" } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi duyệt" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("http://");
    expect(api.createNews).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("Liên kết nguồn"), { target: { value: "https://example.com/giai" } });
    fireEvent.click(screen.getByRole("button", { name: "Lưu nháp" }));
    await waitFor(() => expect(api.createNews).toHaveBeenCalledTimes(1));
    expect(api.createNews).toHaveBeenCalledWith(
      {
        title: "Giải mùa hè", summary: "Giải đôi nam nữ", body: "Thể lệ",
        sourceUrl: "https://example.com/giai", centerId: CENTER, status: "DRAFT",
      },
      expect.stringMatching(/^[A-Za-z0-9_-]{8,128}$/),
    );
  });

  it("gửi lại sau lỗi mạng dùng CÙNG Idempotency-Key (không tạo trùng); sau khi thành công thì đổi khóa mới", async () => {
    api.createNews
      .mockRejectedValueOnce({ response: { status: 503 } })
      .mockResolvedValue(news({ status: "PENDING_REVIEW" }));
    renderAs("center_manager", <NewsProposals />);
    await waitFor(() => expect(screen.getByLabelText("Trung tâm")).toHaveValue(CENTER));
    for (const [label, value] of [["Tiêu đề", "t"], ["Tóm tắt", "s"], ["Nội dung chi tiết", "b"]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Gửi duyệt" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Hệ thống đang bận");
    fireEvent.click(screen.getByRole("button", { name: "Gửi duyệt" }));
    await waitFor(() => expect(api.createNews).toHaveBeenCalledTimes(2));
    const [first, second] = api.createNews.mock.calls.map((call) => call[1]);
    expect(second).toBe(first); // retry cùng khóa

    for (const [label, value] of [["Tiêu đề", "t2"], ["Tóm tắt", "s2"], ["Nội dung chi tiết", "b2"]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(await screen.findByRole("button", { name: "Gửi duyệt" }));
    await waitFor(() => expect(api.createNews).toHaveBeenCalledTimes(3));
    expect(api.createNews.mock.calls[2][1]).not.toBe(first); // bài mới => khóa mới
  });

  it("hiện lỗi tiếng Việt khi server từ chối (403 không quản lý sân)", async () => {
    api.createNews.mockRejectedValue({ response: { status: 403, data: { message: "Bạn không quản lý trung tâm này" } } });
    renderAs("center_manager", <NewsProposals />);
    await waitFor(() => expect(screen.getByLabelText("Trung tâm")).toHaveValue(CENTER));
    for (const [label, value] of [["Tiêu đề", "t"], ["Tóm tắt", "s"], ["Nội dung chi tiết", "b"]]) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Gửi duyệt" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Bạn không quản lý trung tâm này");
  });
});

describe("ReviewReports (center_manager)", () => {
  it("chọn sân, xem đánh giá và gửi báo cáo kèm lý do", async () => {
    api.listCenterReviews.mockResolvedValue({ items: [review()], nextCursor: null, averageRating: 1, reviewCount: 1 });
    api.reportReview.mockResolvedValue({ reportId: "p1", status: "PENDING" });
    renderAs("center_manager", <ReviewReports />);
    expect(await screen.findByText("Quảng cáo cờ bạc")).toBeInTheDocument();
    expect(api.listCenterReviews).toHaveBeenCalledWith(CENTER, { limit: 10 });
    fireEvent.click(screen.getByRole("button", { name: "Báo cáo vi phạm" }));
    fireEvent.change(screen.getByLabelText("Lý do báo cáo"), { target: { value: "SPAM" } });
    fireEvent.click(screen.getByRole("button", { name: "Gửi báo cáo" }));
    await waitFor(() => expect(api.reportReview).toHaveBeenCalledTimes(1));
    expect(api.reportReview.mock.calls[0][0]).toBe("r1");
    expect(api.reportReview.mock.calls[0][1]).toEqual({ reason: "SPAM", details: "" });
    expect(api.reportReview.mock.calls[0][2]).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
    expect(await screen.findByText(/Đã gửi báo cáo/)).toBeInTheDocument();
  });

  it("báo lỗi 409 khi đã báo cáo trước đó", async () => {
    api.listCenterReviews.mockResolvedValue({ items: [review()], nextCursor: null, averageRating: 1, reviewCount: 1 });
    api.reportReview.mockRejectedValue({ response: { status: 409, data: { message: "Bạn đã báo cáo đánh giá này rồi" } } });
    renderAs("center_manager", <ReviewReports />);
    fireEvent.click(await screen.findByRole("button", { name: "Báo cáo vi phạm" }));
    fireEvent.click(screen.getByRole("button", { name: "Gửi báo cáo" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("đã báo cáo đánh giá này rồi");
  });

  it("chủ sân phản hồi công khai đánh giá và hiển thị ngay", async () => {
    api.listCenterReviews.mockResolvedValue({ items: [review()], nextCursor: null, averageRating: 1, reviewCount: 1 });
    api.replyReview.mockResolvedValue(review({ managerReply: "Cảm ơn bạn đã góp ý!" }));
    renderAs("center_manager", <ReviewReports />);
    fireEvent.click(await screen.findByRole("button", { name: "Phản hồi đánh giá" }));
    fireEvent.change(screen.getByLabelText("Nội dung phản hồi công khai"), {
      target: { value: "Cảm ơn bạn đã góp ý!" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lưu phản hồi" }));
    await waitFor(() => expect(api.replyReview).toHaveBeenCalledTimes(1));
    expect(api.replyReview.mock.calls[0][0]).toBe("r1");
    expect(api.replyReview.mock.calls[0][1]).toBe("Cảm ơn bạn đã góp ý!");
    expect(await screen.findByText(/Cảm ơn bạn đã góp ý!/)).toBeInTheDocument();
  });
});

describe("NewsApprovalQueue (super_admin)", () => {
  it("hiển thị hàng đợi chờ duyệt và duyệt & đăng một bài", async () => {
    api.listNews.mockResolvedValue({ items: [news({ status: "PENDING_REVIEW" })], nextCursor: null });
    api.publishNews.mockResolvedValue(news({ status: "PUBLISHED" }));
    renderAs("super_admin", <NewsApprovalQueue />);
    expect(await screen.findByText("Giải giao lưu")).toBeInTheDocument();
    expect(api.listNews).toHaveBeenCalledWith({ status: "PENDING_REVIEW", limit: 20 });
    fireEvent.click(screen.getByRole("button", { name: "Duyệt & đăng" }));
    await waitFor(() => expect(api.publishNews).toHaveBeenCalledWith("n1", { status: "PUBLISHED", reason: undefined }));
    expect(await screen.findByText(/Đã chuyển bài sang trạng thái "Đã đăng"/)).toBeInTheDocument();
    expect(screen.queryByText("Giải giao lưu")).not.toBeInTheDocument();
  });

  it("từ chối bắt buộc có lý do (nút bị khóa khi chưa nhập)", async () => {
    api.listNews.mockResolvedValue({ items: [news({ status: "PENDING_REVIEW" })], nextCursor: null });
    api.publishNews.mockResolvedValue(news({ status: "REJECTED" }));
    renderAs("super_admin", <NewsApprovalQueue />);
    fireEvent.click(await screen.findByRole("button", { name: "Từ chối" }));
    const confirm = screen.getByRole("button", { name: "Xác nhận từ chối" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Lý do từ chối/), { target: { value: "  Thiếu thể lệ  " } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(api.publishNews).toHaveBeenCalledWith("n1", { status: "REJECTED", reason: "  Thiếu thể lệ  " }));
  });

  it("chuyển tab tải đúng trạng thái và cho lưu trữ bài đã đăng; báo lỗi 409 bằng tiếng Việt", async () => {
    api.listNews.mockImplementation(async ({ status }) => ({
      items: status === "PUBLISHED" ? [news({ status: "PUBLISHED" })] : [],
      nextCursor: null,
    }));
    api.publishNews.mockRejectedValue({ response: { status: 409, data: { message: "Không thể chuyển bài từ PUBLISHED sang ARCHIVED" } } });
    renderAs("super_admin", <NewsApprovalQueue />);
    fireEvent.click(await screen.findByRole("tab", { name: "Đã đăng" }));
    fireEvent.click(await screen.findByRole("button", { name: "Lưu trữ" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Không thể chuyển bài");
    expect(api.listNews).toHaveBeenLastCalledWith({ status: "PUBLISHED", limit: 20 });
  });
});

describe("ReviewModeration (super_admin)", () => {
  const report = (over = {}) => ({
    reportId: "p1", reviewId: "r1", reporterUserId: "m1", reason: "SPAM", details: "Cờ bạc",
    status: "PENDING", createdAt: "2030-01-03T00:00:00Z", review: review(), ...over,
  });

  it("ẩn đánh giá bị báo cáo: cần lý do, gọi moderation HIDDEN và gỡ khỏi hàng đợi", async () => {
    api.listReviewReports.mockResolvedValue({ items: [report()], nextCursor: null });
    api.moderateReview.mockResolvedValue(review({ status: "HIDDEN" }));
    renderAs("super_admin", <ReviewModeration />);
    expect(await screen.findByText("Quảng cáo cờ bạc")).toBeInTheDocument();
    expect(screen.getByText(/Spam \/ quảng cáo/)).toBeInTheDocument();
    const hide = screen.getByRole("button", { name: "Ẩn đánh giá" });
    expect(hide).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Lý do kiểm duyệt/), { target: { value: "Quảng cáo cờ bạc trái phép" } });
    fireEvent.click(hide);
    await waitFor(() => expect(api.moderateReview).toHaveBeenCalledWith("r1", { status: "HIDDEN", reason: "Quảng cáo cờ bạc trái phép" }));
    expect(await screen.findByText("Đã ẩn đánh giá.")).toBeInTheDocument();
    expect(screen.queryByText("Quảng cáo cờ bạc")).not.toBeInTheDocument();
  });

  it("bác báo cáo giữ đánh giá hiển thị (PUBLISHED)", async () => {
    api.listReviewReports.mockResolvedValue({ items: [report()], nextCursor: null });
    api.moderateReview.mockResolvedValue(review());
    renderAs("super_admin", <ReviewModeration />);
    await screen.findByText("Quảng cáo cờ bạc");
    fireEvent.change(screen.getByLabelText(/Lý do kiểm duyệt/), { target: { value: "Không vi phạm" } });
    fireEvent.click(screen.getByRole("button", { name: "Bác báo cáo" }));
    await waitFor(() => expect(api.moderateReview).toHaveBeenCalledWith("r1", { status: "PUBLISHED", reason: "Không vi phạm" }));
    expect(await screen.findByText(/Đã bác báo cáo/)).toBeInTheDocument();
  });

  it("tab Đánh giá đã ẩn cho khôi phục", async () => {
    api.listReviewReports.mockResolvedValue({ items: [], nextCursor: null });
    api.listAllReviews.mockResolvedValue({ items: [review({ status: "HIDDEN" })], nextCursor: null });
    api.moderateReview.mockResolvedValue(review());
    renderAs("super_admin", <ReviewModeration />);
    fireEvent.click(await screen.findByRole("tab", { name: "Đánh giá đã ẩn" }));
    await screen.findByText("Quảng cáo cờ bạc");
    expect(api.listAllReviews).toHaveBeenCalledWith({ status: "HIDDEN", limit: 20, cursor: undefined });
    fireEvent.change(screen.getByLabelText(/Lý do kiểm duyệt/), { target: { value: "Đã xác minh hợp lệ" } });
    fireEvent.click(screen.getByRole("button", { name: "Khôi phục" }));
    await waitFor(() => expect(api.moderateReview).toHaveBeenCalledWith("r1", { status: "PUBLISHED", reason: "Đã xác minh hợp lệ" }));
    expect(await screen.findByText("Đã khôi phục đánh giá.")).toBeInTheDocument();
  });

  it("hiện lỗi khi không tải được hàng đợi (403/503) thay vì danh sách rỗng gây hiểu nhầm", async () => {
    api.listReviewReports.mockRejectedValue({ response: { status: 503 } });
    renderAs("super_admin", <ReviewModeration />);
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByText(/Hệ thống đang bận/)).toBeInTheDocument();
    expect(screen.queryByText("Không có mục nào cần xử lý.")).not.toBeInTheDocument();
  });
});
