import React, { useState, useEffect, useContext, useMemo, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  Search,
  LocateFixed,
  Heart,
  Map as MapIcon,
  List,
  Columns2,
  Navigation,
  RotateCcw,
} from "lucide-react";
import "../../../shared/styles/centers.css";
import Footer from "../../../shared/ui/Footer.jsx";
import Header from "../../../shared/ui/Header.jsx";
import { checkMyExistsPendingBooking } from "../../booking/api/booking_service/rest/user.api.js";

import {
  getAllCentersGQL,
  getCenterInfoByIdGQL,
} from "../api/center_service/grahql/center.api.js";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import CenterDetailModal from "./CenterDetailModal.jsx";
import CentersMapView from "../ui/CentersMapView.jsx";
import AppIcon from "../../../shared/ui/AppIcon.tsx";
import {
  buildDirectionsUrl,
  extractDistrict,
  formatDistanceKm,
  getStartingPrice,
  haversineKm,
} from "../utils/geo.js";

const FAVORITES_STORAGE_KEY = "badminton_favorite_centers";

function loadFavoriteIds() {
  try {
    const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function formatPriceVnd(price) {
  if (!Number.isFinite(price)) return null;
  return `Từ ${new Intl.NumberFormat("vi-VN").format(price)}đ/giờ`;
}

const Centers = () => {
  const { user } = useContext(SessionContext);
  const openHours = "05:00 - 24:00";
  const today = new Date().toISOString().split("T")[0];
  const navigate = useNavigate();

  const [centers, setCenters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedCenter, setSelectedCenter] = useState(null);
  const [modalOpen, setModalOpen] = useState(false);

  // Alobo discovery state
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedDistrict, setSelectedDistrict] = useState("ALL");
  const [slotGranularityFilter, setSlotGranularityFilter] = useState("ALL");
  const [maxPriceFilter, setMaxPriceFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState("default");
  const [viewMode, setViewMode] = useState("split");
  const [userLocation, setUserLocation] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsError, setGpsError] = useState("");
  const [selectedMapCenterId, setSelectedMapCenterId] = useState(null);
  const [favoriteIds, setFavoriteIds] = useState(loadFavoriteIds);

  // Dữ liệu đối tác
  const partners = [
    {
      name: "Yonex",
      logo: "/images/partners/yonex.jpg",
      url: "https://www.yonex.com",
    },
    {
      name: "Victor",
      logo: "/images/partners/victor.png",
      url: "https://www.victorsport.com",
    },
    {
      name: "Li-Ning",
      logo: "/images/partners/lining.png",
      url: "https://www.lining.com",
    },
  ];

  const openModal = useCallback((center) => {
    setSelectedCenter(center);
    setModalOpen(true);
  }, []);

  const closeModal = () => {
    setModalOpen(false);
  };

  const toggleFavorite = useCallback((centerId) => {
    setFavoriteIds((prev) => {
      const next = prev.includes(centerId)
        ? prev.filter((id) => id !== centerId)
        : [...prev, centerId];
      try {
        localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, []);

  const requestUserLocation = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGpsError("Trình duyệt không hỗ trợ định vị GPS.");
      return;
    }
    setGpsLoading(true);
    setGpsError("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
        });
        setSortBy("distance");
        setGpsLoading(false);
      },
      () => {
        setGpsError(
          "Không thể lấy vị trí hiện tại. Vui lòng cấp quyền định vị trên trình duyệt.",
        );
        setGpsLoading(false);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  }, []);

  const resetFilters = useCallback(() => {
    setSearchQuery("");
    setSelectedDistrict("ALL");
    setSlotGranularityFilter("ALL");
    setMaxPriceFilter("ALL");
    setSortBy(userLocation ? "distance" : "default");
  }, [userLocation]);

  const fetchCenters = async () => {
    try {
      setLoading(true);
      // Using getAllCentersGQL
      const data = await getAllCentersGQL();
      console.log("Fetched centers data:", data);

      // Map GraphQL data to Component structure
      const mappedCenters = data.map((c) => {
        // 💡 LOGIC MỚI: Ưu tiên ảnh sân (imageUrlList[0]) làm ảnh bìa
        // Nếu không có ảnh sân thì mới dùng logoUrl
        const coverImage =
          c.imageUrlList && c.imageUrlList.length > 0
            ? c.imageUrlList[0]
            : c.logoUrl;

        return {
          ...c,
          _id: c.centerId, // Map centerId to _id for compatibility
          imgUrl: coverImage ? [coverImage] : [], // Map thành mảng chứa 1 ảnh bìa
          // Description and facilities handled in render
        };
      });

      setCenters(mappedCenters);
      setLoading(false);
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchCenters();
  }, []);

  const goToBooking = useCallback(async (centerId) => {
    const navigateToBooking = () => {
      const bookingData = { centerId, date: today };
      localStorage.setItem("bookingData", JSON.stringify(bookingData));
      navigate(`/booking?centerId=${centerId}`);
    };

    // Khách chưa đăng nhập vẫn được vào xem bảng giờ trống & bảng giá (chuẩn Alobo).
    // Chỉ kiểm tra spam và đơn giữ chỗ khi đã đăng nhập.
    if (!user) {
      navigateToBooking();
      return;
    }

    // ============================================================
    // 🛑 2. CHECK SPAM (SIMPLE VERSION)
    // ============================================================
    if (user?.isSpamming) {
      // Chỉ thông báo chung chung, không cần tính toán giờ
      alert(
        `🚫 TÀI KHOẢN TẠM KHÓA!\n\n` +
          `Bạn đang bị chặn đặt sân do vi phạm chính sách "Giữ chỗ không thanh toán" nhiều lần.\n` +
          `Vui lòng thử lại sau 30 phút.`,
      );
      return; // ⛔ Dừng lại ngay, không cho đi tiếp
    }
    // ============================================================

    try {
      const checkResult = await checkMyExistsPendingBooking(centerId);

      if (checkResult && checkResult.exists) {
        alert(
          "⚠️ BẠN ĐANG CÓ ĐƠN GIỮ CHỖ!\n\n" +
            "Bạn đã có một đơn đang giữ chỗ tại trung tâm này.\n" +
            "Vui lòng xem lịch sử đặt sân hoặc chờ đơn giữ chỗ tự hết hạn.",
        );
      } else {
        const centerInfo = await getCenterInfoByIdGQL(centerId);

        if (centerInfo) {
          localStorage.setItem("centerName", centerInfo.name);
        }
        navigateToBooking();
      }
    } catch (error) {
      if (error?.response?.status === 401) {
        navigateToBooking();
        return;
      }
      alert("Lỗi kiểm tra booking pending: " + error.message);
    }
  }, [user, today, navigate]);

  const districts = useMemo(() => {
    const unique = new Set();
    for (const c of centers) {
      const dist = extractDistrict(c.address);
      if (dist && dist !== "Khác") unique.add(dist);
    }
    return Array.from(unique);
  }, [centers]);

  const enrichedCenters = useMemo(() => {
    return centers.map((c) => {
      const district = extractDistrict(c.address);
      const startingPrice = getStartingPrice(c);
      const distanceKm = userLocation
        ? haversineKm(userLocation.lat, userLocation.lng, c.latitude, c.longitude)
        : null;
      return {
        ...c,
        district,
        startingPrice,
        distanceKm,
      };
    });
  }, [centers, userLocation]);

  const filteredCenters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const maxPrice = maxPriceFilter === "ALL" ? null : Number(maxPriceFilter);

    const list = enrichedCenters.filter((c) => {
      if (selectedDistrict === "FAVORITES" && !favoriteIds.includes(c._id)) {
        return false;
      }
      if (
        selectedDistrict !== "ALL" &&
        selectedDistrict !== "FAVORITES" &&
        c.district !== selectedDistrict
      ) {
        return false;
      }
      if (
        slotGranularityFilter !== "ALL" &&
        Number(c.slotGranularity || 60) !== Number(slotGranularityFilter)
      ) {
        return false;
      }
      if (maxPrice !== null) {
        if (!Number.isFinite(c.startingPrice) || c.startingPrice > maxPrice) {
          return false;
        }
      }
      if (q) {
        const haystack = [
          c.name,
          c.address,
          c.description,
          Array.isArray(c.facilities) ? c.facilities.join(" ") : "",
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === "distance") {
      return [...list].sort((a, b) => {
        const aDist = a.distanceKm ?? Number.POSITIVE_INFINITY;
        const bDist = b.distanceKm ?? Number.POSITIVE_INFINITY;
        return aDist - bDist;
      });
    }
    if (sortBy === "price_asc") {
      return [...list].sort((a, b) => {
        const aPrice = a.startingPrice ?? Number.POSITIVE_INFINITY;
        const bPrice = b.startingPrice ?? Number.POSITIVE_INFINITY;
        return aPrice - bPrice;
      });
    }
    if (sortBy === "courts_desc") {
      return [...list].sort(
        (a, b) => (Number(b.totalCourts) || 0) - (Number(a.totalCourts) || 0),
      );
    }
    return list;
  }, [
    enrichedCenters,
    searchQuery,
    selectedDistrict,
    favoriteIds,
    slotGranularityFilter,
    maxPriceFilter,
    sortBy,
  ]);

  const totalCourtsCount = useMemo(
    () => centers.reduce((sum, c) => sum + (Number(c.totalCourts) || 0), 0),
    [centers],
  );

  const hasActiveFilters =
    searchQuery.trim() !== "" ||
    selectedDistrict !== "ALL" ||
    slotGranularityFilter !== "ALL" ||
    maxPriceFilter !== "ALL";

  const renderFacilities = (facilities) => {
    if (!facilities || facilities.length === 0) return null;
    return (
      <div className="center-facilities">
        {facilities.map((facility, index) => (
          <span key={index} className="facility-tag">
            {facility}
          </span>
        ))}
      </div>
    );
  };

  return (
    <>
      <Header />

      <div className="centers-page">
        <div className="hero-section">
          <div className="hero-content">
            <h1>Chọn Cơ Sở Yêu Thích Của Bạn</h1>
            <p>Tìm và đặt sân cầu lông tốt nhất tại Hà Nội</p>
            <div className="hero-stats">
              <div className="stat-item">
                <AppIcon className="medal" />
                <div className="stat-info">
                  <span className="stat-number">{centers.length || 4}</span>
                  <span className="stat-label">Cơ sở hàng đầu</span>
                </div>
              </div>
              <div className="stat-item">
                <AppIcon className="table-tennis" />
                <div className="stat-info">
                  <span className="stat-number">{totalCourtsCount || 19}</span>
                  <span className="stat-label">Sân cầu lông</span>
                </div>
              </div>
              <div className="stat-item">
                <AppIcon className="users" />
                <div className="stat-info">
                  <span className="stat-number">1000+</span>
                  <span className="stat-label">Đặt sân/tháng</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="centers-header">
          <h2>Các Cơ Sở Cầu Lông tại Hà Nội</h2>
          <p>Tìm sân theo vị trí GPS, khu vực quận hoặc chọn trực tiếp trên bản đồ</p>
        </div>

        {!loading && !error && (
          <section
            className="mx-auto mb-8 max-w-[1400px] px-4 sm:px-6 lg:px-10"
            aria-label="Bộ lọc tìm kiếm sân cầu lông"
          >
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm space-y-4">
              {/* Row 1: Search, GPS, View toggle */}
              <div className="flex flex-col lg:flex-row gap-3 lg:items-center lg:justify-between">
                <div className="relative flex-1">
                  <Search
                    size={18}
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm tên sân, đường, quận (VD: Duy Tân, Cầu Giấy, thảm Yonex)..."
                    aria-label="Tìm kiếm cụm sân"
                    data-testid="centers-search-input"
                    className="w-full rounded-xl border border-slate-300 bg-slate-50/70 pl-10 pr-4 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={requestUserLocation}
                    disabled={gpsLoading}
                    data-testid="centers-gps-button"
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${
                      userLocation
                        ? "border-blue-600 bg-blue-50 text-blue-700"
                        : "border-emerald-600 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                    }`}
                  >
                    <LocateFixed size={16} />
                    {gpsLoading
                      ? "Đang định vị..."
                      : userLocation
                        ? "Đã bật GPS • Gần tôi nhất"
                        : "Gần tôi nhất"}
                  </button>

                  <div
                    role="group"
                    aria-label="Chế độ hiển thị"
                    className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1"
                  >
                    <button
                      type="button"
                      onClick={() => setViewMode("split")}
                      aria-pressed={viewMode === "split"}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        viewMode === "split"
                          ? "bg-white text-emerald-700 shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <Columns2 size={14} /> Bản đồ + Danh sách
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("list")}
                      aria-pressed={viewMode === "list"}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        viewMode === "list"
                          ? "bg-white text-emerald-700 shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <List size={14} /> Danh sách
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("map")}
                      aria-pressed={viewMode === "map"}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        viewMode === "map"
                          ? "bg-white text-emerald-700 shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      <MapIcon size={14} /> Bản đồ
                    </button>
                  </div>
                </div>
              </div>

              {gpsError && (
                <p role="alert" className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                  {gpsError}
                </p>
              )}

              {/* Row 2: District chips + Favorites + Granularity + Max Price + Sort */}
              <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-3 pt-1 border-t border-slate-100">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedDistrict("ALL")}
                    className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      selectedDistrict === "ALL"
                        ? "bg-emerald-700 text-white"
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    Tất cả ({centers.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedDistrict("FAVORITES")}
                    data-testid="filter-favorites-chip"
                    className={`inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      selectedDistrict === "FAVORITES"
                        ? "bg-rose-600 text-white"
                        : "bg-rose-50 text-rose-700 hover:bg-rose-100"
                    }`}
                  >
                    <Heart size={12} fill={selectedDistrict === "FAVORITES" ? "currentColor" : "none"} />
                    Yêu thích ({favoriteIds.length})
                  </button>
                  {districts.map((dist) => (
                    <button
                      key={dist}
                      type="button"
                      onClick={() => setSelectedDistrict(dist)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        selectedDistrict === dist
                          ? "bg-emerald-700 text-white"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                    >
                      {dist}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={slotGranularityFilter}
                    onChange={(e) => setSlotGranularityFilter(e.target.value)}
                    aria-label="Lọc theo bước nhảy khung giờ"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
                  >
                    <option value="ALL">Mọi bước giờ</option>
                    <option value="30">Khung 30 phút</option>
                    <option value="60">Khung 60 phút</option>
                  </select>

                  <select
                    value={maxPriceFilter}
                    onChange={(e) => setMaxPriceFilter(e.target.value)}
                    aria-label="Lọc theo mức giá khởi điểm"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
                  >
                    <option value="ALL">Mọi mức giá</option>
                    <option value="90000">Giá từ ≤ 90k/h</option>
                    <option value="120000">Giá từ ≤ 120k/h</option>
                    <option value="150000">Giá từ ≤ 150k/h</option>
                  </select>

                  <select
                    value={sortBy}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === "distance" && !userLocation) {
                        requestUserLocation();
                      }
                      setSortBy(val);
                    }}
                    aria-label="Sắp xếp danh sách sân"
                    className="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-600 focus:outline-none"
                  >
                    <option value="default">Mặc định</option>
                    <option value="distance">Gần tôi nhất (GPS)</option>
                    <option value="price_asc">Giá thấp đến cao</option>
                    <option value="courts_desc">Nhiều sân nhất</option>
                  </select>

                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                    >
                      <RotateCcw size={12} /> Đặt lại
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {loading ? (
          <p data-testid="centers-loading-message" className="text-center py-8 text-slate-600">
            Đang tải...
          </p>
        ) : error ? (
          <p data-testid="centers-error-message" className="text-center py-8 text-rose-600">
            Error: {error}
          </p>
        ) : filteredCenters.length === 0 ? (
          <div className="mx-auto max-w-xl rounded-2xl border border-slate-200 bg-white p-10 text-center shadow-sm">
            <p className="text-base font-semibold text-slate-800">
              Không tìm thấy cụm sân phù hợp bộ lọc hiện tại.
            </p>
            <p className="mt-1 text-sm text-slate-500">
              Thử đổi quận, nới mức giá hoặc xóa từ khóa tìm kiếm để xem toàn bộ cụm sân.
            </p>
            <button
              type="button"
              onClick={resetFilters}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 cursor-pointer"
            >
              <RotateCcw size={14} /> Xóa bộ lọc
            </button>
          </div>
        ) : (
          <div
            className={
              viewMode === "split"
                ? "mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start"
                : viewMode === "map"
                  ? "mx-auto max-w-[1400px] px-4 sm:px-6 lg:px-10"
                  : ""
            }
          >
            {viewMode !== "map" && (
              <div
                className={`centers-grid ${viewMode === "split" ? "lg:col-span-7" : ""}`}
                style={
                  viewMode === "split"
                    ? {
                        gridTemplateColumns: "1fr",
                        padding: 0,
                        gap: "24px",
                        margin: 0,
                        maxWidth: "none",
                      }
                    : undefined
                }
              >
                {filteredCenters.map((center) => {
                  const isFavorite = favoriteIds.includes(center._id);
                  const distanceLabel = formatDistanceKm(center.distanceKm);
                  const priceLabel = formatPriceVnd(center.startingPrice);
                  return (
                    <div
                      key={center._id}
                      className={`center-card ${
                        selectedMapCenterId === center._id
                          ? "ring-2 ring-emerald-600"
                          : ""
                      }`}
                      data-testid={`center-card-${center._id}`}
                      onMouseEnter={() => setSelectedMapCenterId(center._id)}
                    >
                      <div className="center-image">
                        <img
                          src={
                            center.imgUrl && center.imgUrl[0]
                              ? center.imgUrl[0]
                              : "/images/default.png"
                          }
                          alt={center.name}
                          onError={(e) => {
                            e.target.src = "/images/default.png";
                          }}
                          data-testid={`center-image-${center._id}`}
                        />
                        <div
                          className="center-badge"
                          data-testid={`center-total-courts-badge-${center._id}`}
                        >
                          <AppIcon className="table-tennis" /> {center.totalCourts}{" "}
                          sân
                        </div>
                        {center.popularity && (
                          <div
                            className="center-popular-tag"
                            data-testid={`center-popularity-${center._id}`}
                          >
                            <AppIcon className="fire" /> {center.popularity}
                          </div>
                        )}
                        {center.promotion && (
                          <div
                            className="center-promo-badge"
                            data-testid={`center-promotion-${center._id}`}
                          >
                            <AppIcon className="tags" /> {center.promotion}
                          </div>
                        )}
                      </div>
                      <div className="center-info">
                        <div className="center-header">
                          <h2 data-testid={`center-name-${center._id}`}>
                            {center.name}
                          </h2>
                          <button
                            type="button"
                            onClick={() => toggleFavorite(center._id)}
                            aria-pressed={isFavorite}
                            aria-label={
                              isFavorite
                                ? `Bỏ yêu thích ${center.name}`
                                : `Yêu thích ${center.name}`
                            }
                            data-testid={`favorite-button-${center._id}`}
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full border transition-colors cursor-pointer ${
                              isFavorite
                                ? "border-rose-200 bg-rose-50 text-rose-600"
                                : "border-slate-200 bg-white text-slate-400 hover:text-rose-500"
                            }`}
                          >
                            <Heart
                              size={18}
                              fill={isFavorite ? "currentColor" : "none"}
                            />
                          </button>
                        </div>

                        <div className="mb-3 flex flex-wrap items-center gap-2">
                          {distanceLabel && (
                            <span
                              data-testid={`center-distance-${center._id}`}
                              className="inline-flex items-center rounded-full bg-blue-50 px-2.5 py-0.5 text-xs font-semibold text-blue-700"
                            >
                              Cách {distanceLabel}
                            </span>
                          )}
                          {priceLabel && (
                            <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">
                              {priceLabel}
                            </span>
                          )}
                          <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                            Bước {center.slotGranularity === 30 ? "30" : "60"} phút
                          </span>
                        </div>

                        <div
                          className="center-booking-stats"
                          data-testid={`center-booking-stats-${center._id}`}
                        >
                          <AppIcon className="calendar-check" />
                          <span>{center.bookingCount || 0}+ lượt đặt tháng này</span>
                        </div>
                        <p
                          className="center-address"
                          data-testid={`center-address-${center._id}`}
                        >
                          <AppIcon className="map-marker-alt" /> {center.address}
                        </p>
                        <div className="center-divider"></div>
                        {center.description && (
                          <p
                            className="center-description"
                            data-testid={`center-description-${center._id}`}
                          >
                            {center.description}
                          </p>
                        )}
                        {renderFacilities(center.facilities)}

                        <div className="center-footer">
                          <div className="center-details">
                            <span data-testid={`center-open-hours-${center._id}`}>
                              <AppIcon className="clock" /> {openHours}
                            </span>
                            <span data-testid={`center-phone-${center._id}`}>
                              <AppIcon className="phone" />{" "}
                              {center.phone || "Liên hệ"}
                            </span>
                          </div>
                          <div className="center-action-buttons">
                            <a
                              href={buildDirectionsUrl(center)}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Chỉ đường Google Maps"
                              data-testid={`center-directions-link-${center._id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 transition-colors"
                            >
                              <Navigation size={14} /> Chỉ đường
                            </a>
                            <button
                              className="view-details-btn"
                              onClick={() => openModal(center)}
                              title="Xem chi tiết"
                              data-testid={`center-details-button-${center._id}`}
                            >
                              <AppIcon className="eye" />
                            </button>
                            <button
                              onClick={() => goToBooking(center._id)}
                              className="book-center-btn"
                              data-testid={`book-now-button-${center._id}`}
                            >
                              <span>Đặt Sân Ngay</span>
                              <AppIcon className="arrow-right" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {viewMode !== "list" && (
              <div
                className={
                  viewMode === "split"
                    ? "lg:col-span-5 lg:sticky lg:top-24"
                    : "w-full"
                }
              >
                <CentersMapView
                  centers={filteredCenters}
                  userLocation={userLocation}
                  selectedCenterId={selectedMapCenterId}
                  onSelectCenter={setSelectedMapCenterId}
                  onOpenDetails={openModal}
                  onBookCenter={goToBooking}
                  heightClass={
                    viewMode === "map" ? "h-[540px]" : "h-[420px] lg:h-[640px]"
                  }
                />
              </div>
            )}
          </div>
        )}

        <div className="partners-section">
          <div className="section-header">
            <h2>Đối Tác Của Chúng Tôi</h2>
            <p>Hợp tác cùng những thương hiệu cầu lông hàng đầu thế giới</p>
          </div>

          <div className="partners-logo-container">
            {partners.map((partner, index) => (
              <a
                href={partner.url}
                target="_blank"
                rel="noopener noreferrer"
                className="partner-logo"
                key={index}
                data-testid={`partner-logo-${partner.name.toLowerCase().replace(/\s/g, "-")}`}
              >
                <img src={partner.logo} alt={partner.name} />
              </a>
            ))}
          </div>
        </div>

        <div className="centers-info-section">
          <div className="info-card" data-testid="info-card-safe-booking">
            <div className="info-icon">
              <AppIcon className="shield-alt" />
            </div>
            <h3>Đặt Sân An Toàn</h3>
            <p>Thanh toán bảo mật và đảm bảo hoàn tiền nếu có vấn đề</p>
          </div>
          <div className="info-card" data-testid="info-card-fast-booking">
            <div className="info-icon">
              <AppIcon className="bolt" />
            </div>
            <h3>Đặt Sân Nhanh Chóng</h3>
            <p>Chỉ mất vài phút để hoàn tất đặt sân và nhận xác nhận</p>
          </div>
          <div className="info-card" data-testid="info-card-quality-experience">
            <div className="info-icon">
              <AppIcon className="chart-line" />
            </div>
            <h3>Trải Nghiệm Chất Lượng</h3>
            <p>Tất cả các cơ sở đều được đánh giá và kiểm duyệt chất lượng</p>
          </div>
        </div>

        {selectedCenter && (
          <CenterDetailModal
            center={selectedCenter}
            isOpen={modalOpen}
            onClose={closeModal}
            onBookCenter={goToBooking}
            data-testid="center-detail-modal"
          />
        )}
      </div>

      <Footer />
    </>
  );
};

export default Centers;
