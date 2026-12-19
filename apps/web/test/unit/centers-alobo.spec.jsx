import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Centers from "../../src/features/centers/pages/Centers.jsx";
import { SessionContext } from "../../src/shared/session/SessionContext.jsx";
import {
  buildDirectionsUrl,
  extractDistrict,
  getStartingPrice,
  haversineKm,
} from "../../src/features/centers/utils/geo.js";
import * as centerApi from "../../src/features/centers/api/center_service/grahql/center.api.js";
import * as userApi from "../../src/features/booking/api/booking_service/rest/user.api.js";

vi.mock("../../src/shared/ui/Header.jsx", () => ({
  default: () => <header data-testid="mock-header" />,
}));
vi.mock("../../src/shared/ui/Footer.jsx", () => ({
  default: () => <footer data-testid="mock-footer" />,
}));
vi.mock("../../src/features/centers/ui/CentersMapView.jsx", () => ({
  default: ({ centers }) => (
    <div data-testid="centers-map-view">Map ({centers.length})</div>
  ),
}));
vi.mock("../../src/features/content/ui/CenterReviews.jsx", () => ({
  default: () => <div data-testid="mock-center-reviews" />,
}));
vi.mock("../../src/features/centers/api/center_service/grahql/center.api.js", () => ({
  getAllCentersGQL: vi.fn(),
  getCenterInfoByIdGQL: vi.fn(),
}));
vi.mock("../../src/features/booking/api/booking_service/rest/user.api.js", () => ({
  checkMyExistsPendingBooking: vi.fn(),
}));

const MOCK_CENTERS = [
  {
    centerId: "c-cau-giay",
    name: "Cầu Lông Xanh — Cầu Giấy",
    address: "18 Duy Tân, Cầu Giấy, Hà Nội",
    phone: "0901234567",
    description: "Sân thảm trong nhà",
    facilities: ["Bãi đỗ xe"],
    latitude: 21.0315,
    longitude: 105.7832,
    totalCourts: 4,
    slotGranularity: 60,
    bookingCount: 45,
    logoUrl: "/images/partners/yonex.jpg",
    imageUrlList: ["/images/center1.jpg"],
    pricing: {
      weekday: [{ startTime: "05:00", endTime: "17:00", price: 80000 }],
      weekend: [{ startTime: "05:00", endTime: "24:00", price: 130000 }],
    },
  },
  {
    centerId: "c-thanh-xuan",
    name: "Sân Victory — Thanh Xuân",
    address: "85 Lê Văn Lương, Thanh Xuân, Hà Nội",
    phone: "0912345678",
    description: "6 sân thảm Yonex",
    facilities: ["Căng vợt lấy ngay"],
    latitude: 21.0056,
    longitude: 105.8027,
    totalCourts: 6,
    slotGranularity: 30,
    bookingCount: 60,
    logoUrl: "/images/partners/victor.png",
    imageUrlList: ["/images/center2.jpg"],
    pricing: {
      weekday: [{ startTime: "05:00", endTime: "16:00", price: 90000 }],
      weekend: [{ startTime: "05:00", endTime: "24:00", price: 150000 }],
    },
  },
  {
    centerId: "c-hoang-mai",
    name: "Nhà Thi Đấu Hoàng Mai",
    address: "120 Linh Đàm, Hoàng Mai, Hà Nội",
    phone: "0923456789",
    description: "Chuẩn thi đấu",
    facilities: ["Khán đài"],
    latitude: 20.9675,
    longitude: 105.8342,
    totalCourts: 5,
    slotGranularity: 60,
    bookingCount: 30,
    logoUrl: "/images/partners/lining.png",
    imageUrlList: ["/images/center3.jpg"],
    pricing: {
      weekday: [{ startTime: "05:00", endTime: "17:00", price: 75000 }],
      weekend: [],
    },
  },
];

describe("geo helpers", () => {
  it("computes haversine distance in km and handles missing coordinates", () => {
    const km = haversineKm(21.0315, 105.7832, 21.0056, 105.8027);
    expect(km).toBeGreaterThan(3);
    expect(km).toBeLessThan(4.5);
    expect(haversineKm(21.0315, 105.7832, null, 105.8)).toBeNull();
  });

  it("extracts district, starting price, and Google Maps directions url", () => {
    expect(extractDistrict("18 Duy Tân, Cầu Giấy, Hà Nội")).toBe("Cầu Giấy");
    expect(extractDistrict("Số 5, Ngõ 1, Quận Đống Đa, TP. Hà Nội")).toBe("Đống Đa");
    expect(getStartingPrice(MOCK_CENTERS[0])).toBe(80000);
    expect(getStartingPrice({ pricing: { weekday: [], weekend: [] } })).toBeNull();
    expect(buildDirectionsUrl(MOCK_CENTERS[0])).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=21.0315,105.7832",
    );
    expect(buildDirectionsUrl({ address: "18 Duy Tân, Hà Nội" })).toContain(
      "https://www.google.com/maps/search/?api=1&query=",
    );
  });
});

describe("Centers discovery Alobo features", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    centerApi.getAllCentersGQL.mockResolvedValue(MOCK_CENTERS);
  });

  function BookingRouteSpy() {
    const location = useLocation();
    return (
      <div data-testid="booking-route-spy">
        {location.pathname}
        {location.search}
      </div>
    );
  }

  function renderCenters(sessionValue = { user: null, loading: false }) {
    return render(
      <MemoryRouter initialEntries={["/centers"]}>
        <SessionContext.Provider value={sessionValue}>
          <Routes>
            <Route path="/centers" element={<Centers />} />
            <Route path="/booking" element={<BookingRouteSpy />} />
          </Routes>
        </SessionContext.Provider>
      </MemoryRouter>,
    );
  }

  it("filters by search query, district chip, and slot granularity", async () => {
    renderCenters();
    await screen.findByTestId("center-card-c-cau-giay");

    fireEvent.change(screen.getByTestId("centers-search-input"), {
      target: { value: "Linh Đàm" },
    });
    expect(screen.queryByTestId("center-card-c-cau-giay")).toBeNull();
    expect(screen.getByTestId("center-card-c-hoang-mai")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: /Đặt lại/i }));
    expect(screen.getByTestId("center-card-c-cau-giay")).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Thanh Xuân" }));
    expect(screen.getByTestId("center-card-c-thanh-xuan")).toBeVisible();
    expect(screen.queryByTestId("center-card-c-cau-giay")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Tất cả/i }));
    fireEvent.change(screen.getByLabelText("Lọc theo bước nhảy khung giờ"), {
      target: { value: "30" },
    });
    expect(screen.getByTestId("center-card-c-thanh-xuan")).toBeVisible();
    expect(screen.queryByTestId("center-card-c-cau-giay")).toBeNull();
  });

  it("persists favorites in localStorage and filters by favorites chip", async () => {
    renderCenters();
    await screen.findByTestId("center-card-c-cau-giay");

    fireEvent.click(screen.getByTestId("favorite-button-c-cau-giay"));
    expect(
      JSON.parse(localStorage.getItem("badminton_favorite_centers")),
    ).toEqual(["c-cau-giay"]);

    fireEvent.click(screen.getByTestId("filter-favorites-chip"));
    expect(screen.getByTestId("center-card-c-cau-giay")).toBeVisible();
    expect(screen.queryByTestId("center-card-c-thanh-xuan")).toBeNull();
  });

  it("sorts centers nearest-first when GPS is enabled", async () => {
    const getCurrentPosition = vi.fn((success) =>
      success({ coords: { latitude: 20.968, longitude: 105.834 } }),
    );
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: { getCurrentPosition },
    });

    renderCenters();
    await screen.findByTestId("center-card-c-cau-giay");

    fireEvent.click(screen.getByTestId("centers-gps-button"));

    await waitFor(() => {
      expect(screen.getByTestId("center-distance-c-hoang-mai")).toBeVisible();
    });

    const cards = screen.getAllByTestId(/^center-card-/);
    expect(cards[0].getAttribute("data-testid")).toBe("center-card-c-hoang-mai");
  });

  it("lets guests click book now on a card without calling pending-booking check", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    renderCenters({ user: null, loading: false });
    await screen.findByTestId("book-now-button-c-cau-giay");

    fireEvent.click(screen.getByTestId("book-now-button-c-cau-giay"));

    expect(await screen.findByTestId("booking-route-spy")).toHaveTextContent(
      "/booking?centerId=c-cau-giay",
    );
    expect(userApi.checkMyExistsPendingBooking).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it("uses the same guest booking flow from the center detail modal", async () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => {});
    centerApi.getCenterInfoByIdGQL.mockResolvedValue(MOCK_CENTERS[0]);
    renderCenters({ user: null, loading: false });
    await screen.findByTestId("center-details-button-c-cau-giay");

    fireEvent.click(screen.getByTestId("center-details-button-c-cau-giay"));
    const modalBookBtn = await screen.findByTestId("modal-book-now-button");
    fireEvent.click(modalBookBtn);

    expect(await screen.findByTestId("booking-route-spy")).toHaveTextContent(
      "/booking?centerId=c-cau-giay",
    );
    expect(userApi.checkMyExistsPendingBooking).not.toHaveBeenCalled();
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });
});
