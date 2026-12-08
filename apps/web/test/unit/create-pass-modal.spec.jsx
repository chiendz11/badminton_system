import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CreatePassModal from "../../src/features/pass/ui/CreatePassModal.jsx";
import http from "../../src/shared/api/http.js";

const BOOKING_ID = "55555555-5555-4555-8555-555555555555";
const booking = {
  bookingId: BOOKING_ID,
  center: "Cầu Giấy",
  court_time: "Sân 1: 17:00–18:00",
  date: "2030-01-07",
  price: 200000,
};

let requests;
let eligibility;

beforeEach(() => {
  requests = [];
  eligibility = { bookingId: BOOKING_ID, eligible: true, reasons: [] };
  http.defaults.adapter = async (config) => {
    requests.push(config);
    if (config.url.endsWith("/pass-eligibility"))
      return { status: 200, statusText: "OK", headers: {}, config, data: eligibility };
    return {
      status: 201,
      statusText: "Created",
      headers: {},
      config,
      data: { id: "11111111-1111-4111-8111-111111111111", status: "ACTIVE" },
    };
  };
});

describe("Đăng pass modal", () => {
  it("checks eligibility, defaults to the original price and sends `description`", async () => {
    const onCreated = vi.fn();
    render(<CreatePassModal booking={booking} onClose={() => {}} onCreated={onCreated} />);

    const submit = screen.getByRole("button", { name: "Xác nhận đăng" });
    await waitFor(() => expect(submit).toBeEnabled());
    expect(requests[0].url).toBe(`/api/booking/bookings/${BOOKING_ID}/pass-eligibility`);
    expect(screen.getByRole("spinbutton")).toHaveValue(200000);

    fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "150000" } });
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Bận đột xuất" } });
    fireEvent.click(submit);

    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    const create = requests.find((r) => r.method === "post");
    expect(create.url).toBe("/api/booking/pass-posts");
    expect(JSON.parse(create.data)).toEqual({
      bookingId: BOOKING_ID,
      resalePrice: 150000,
      description: "Bận đột xuất",
    });
    expect(JSON.parse(create.data)).not.toHaveProperty("desc");
    expect(create.headers["Idempotency-Key"]).toMatch(/.{8,}/);
  });

  it("shows ineligibility reasons in Vietnamese and blocks submit", async () => {
    eligibility = { bookingId: BOOKING_ID, eligible: false, reasons: ["BOOKING_STARTED", "POST_EXISTS"] };
    render(<CreatePassModal booking={booking} onClose={() => {}} onCreated={() => {}} />);
    expect(await screen.findByText(/đã đến giờ chơi hoặc sắp bắt đầu/)).toBeInTheDocument();
    expect(screen.getByText(/đã có tin pass đang mở/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Xác nhận đăng" })).toBeDisabled();
    expect(requests.some((r) => r.method === "post")).toBe(false);
  });

  it("shows the server's message when posting fails", async () => {
    http.defaults.adapter = async (config) => {
      requests.push(config);
      if (config.url.endsWith("/pass-eligibility"))
        return { status: 200, statusText: "OK", headers: {}, config, data: eligibility };
      throw { response: { status: 409, data: { statusCode: 409, message: "Booking này đã có bài pass đang mở", requestId: "r-1" } }, config };
    };
    render(<CreatePassModal booking={booking} onClose={() => {}} onCreated={() => {}} />);
    const submit = screen.getByRole("button", { name: "Xác nhận đăng" });
    await waitFor(() => expect(submit).toBeEnabled());
    fireEvent.click(submit);
    expect(await screen.findByText("Booking này đã có bài pass đang mở")).toBeInTheDocument();
  });
});
