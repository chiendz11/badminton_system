import React, { useState, useEffect, useCallback, useRef } from "react";
import { getBookingHistory } from "../api/booking_service/rest/user.api.js";
// Import API GraphQL
import { getAllCentersGQL } from "../../centers/api/center_service/grahql/center.api.js";
import { listPassPosts } from "../../pass/api/passPosts.js";
import { formatDate, formatVnd, slotRanges } from "../../pass/ui/passFormat.js";
import {
  URGENT_MS,
  formatRemaining,
  remainingMs,
  useNow,
} from "../../payments/ui/countdown.js";
import AppIcon from "../../../shared/ui/AppIcon.tsx";
import {
  BookingReviewModal,
  DisputeReportModal,
} from "../../trust/components/ReviewAndDisputeModals";
import CheckInTicketModal from "./CheckInTicketModal.jsx";

// Badge for the owner's latest pass post on a booking (booking view `passPost`).
const PASS_BADGE = {
  ACTIVE: { className: "status-pass-active", label: "Pass: Đang rao" },
  SOLD: { className: "status-pass-sold", label: "Pass: Đã bán" },
  EXPIRED: { className: "status-pass-closed", label: "Pass: Hết hạn" },
  CANCELLED: { className: "status-pass-closed", label: "Pass: Đã gỡ" },
};

const SOLD_PREVIEW_LIMIT = 10;

const HistoryTab = ({
  user,
  navigate,
  promptAction,
  onPay,
  onResumePay,
  onManualVietQr,
  payingBookingId,
  getStatusClass,
  getStatusText,
}) => {
  const userId = user?.userId;

  // --- 1. STATE MANAGEMENT ---
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(false);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [limit, setLimit] = useState(10);
  const [total, setTotal] = useState(0);

  // Filter State
  const [filterStatus, setFilterStatus] = useState("all");
  const [filterCenter, setFilterCenter] = useState("all");
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");
  const [filterSearch, setFilterSearch] = useState("");

  // Data
  const [centers, setCenters] = useState([]);
  // Bookings this user sold on the pass market: they now belong to the buyer
  // and leave this history, so the listing is shown separately.
  const [soldPosts, setSoldPosts] = useState([]);

  // Modal State
  const [reviewTarget, setReviewTarget] = useState(null);
  const [disputeTarget, setDisputeTarget] = useState(null);
  const [ticketTarget, setTicketTarget] = useState(null);

  // Polling Ref to manage interval
  const pollingIntervalRef = useRef(null);

  // --- 2. EFFECT: FETCH CENTERS ---
  useEffect(() => {
    const fetchCenters = async () => {
      try {
        const centersData = await getAllCentersGQL();
        if (Array.isArray(centersData)) {
          setCenters(centersData);
        }
      } catch (error) {
        console.error("Failed to load centers via GraphQL", error);
      }
    };
    fetchCenters();
  }, []);

  useEffect(() => {
    if (!userId) return undefined;
    let active = true;
    listPassPosts({ mine: true, status: "SOLD", limit: SOLD_PREVIEW_LIMIT })
      .then((page) => {
        if (active) setSoldPosts(page.items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [userId]);

  // --- 3. FETCH HISTORY API (REUSABLE FUNCTION) ---
  // Added 'isBackground' param to prevent showing loading spinner during polling
  const fetchBookingHistory = useCallback(
    async (isBackground = false) => {
      if (!userId) return;

      if (!isBackground) setLoading(true);

      try {
        const params = {
          page: currentPage,
          limit: limit,
          ...(filterStatus !== "all" && { status: filterStatus }),
          ...(filterCenter !== "all" && { centerId: filterCenter }),
          ...(filterFrom && { dateFrom: filterFrom }),
          ...(filterTo && { dateTo: filterTo }),
          ...(filterSearch && { search: filterSearch }),
        };

        const data = await getBookingHistory(userId, params);

        const mappedHistory = (data.bookingHistory || []).map((item) => ({
          ...item,
          status: item.status,

          createdAt: item.createdAt || new Date().toISOString(),
        }));

        setHistory(mappedHistory);
        setTotal(data.total || 0);
        setTotalPages(data.totalPages || 1);
      } catch (error) {
        console.error("Failed to fetch history:", error);
        if (!isBackground) setHistory([]);
      } finally {
        if (!isBackground) setLoading(false);
      }
    },
    [
      userId,
      currentPage,
      limit,
      filterStatus,
      filterCenter,
      filterFrom,
      filterTo,
      filterSearch,
    ],
  );

  // --- 4. INITIAL FETCH ---
  useEffect(() => {
    fetchBookingHistory();
  }, [fetchBookingHistory]);

  // --- 5. SMART POLLING MECHANISM ---
  useEffect(() => {
    // Check nếu có bất kỳ booking nào đang 'pending'
    const hasPendingBookings = history.some(
      (item) => item.status === "pending",
    );

    if (hasPendingBookings) {
      // Nếu có pending -> Bật Polling
      if (!pollingIntervalRef.current) {
        console.log(">> Polling started (Pending booking detected)...");
        pollingIntervalRef.current = setInterval(() => {
          fetchBookingHistory(true); // Gọi API ngầm (không xoay spinner)
        }, 15000); // Poll mỗi 15 giây
      }
    } else {
      // Nếu không còn pending -> Tắt Polling để tiết kiệm tài nguyên
      if (pollingIntervalRef.current) {
        console.log("<< Polling stopped (No pending bookings).");
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    }

    // Cleanup khi unmount
    return () => {
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
      }
    };
  }, [history, fetchBookingHistory]);

  // --- 5b. COUNTDOWNS (payment link, pending hold) ---
  const countdowns = history.some(
    (item) =>
      (item.paymentStatus === "UNPAID" && item.pendingPayment) ||
      (item.status === "pending" && item.expiresAt),
  );
  const now = useNow(countdowns);
  const holdExpired = history.some(
    (item) =>
      item.status === "pending" &&
      item.expiresAt &&
      remainingMs(item.expiresAt, now) === 0,
  );
  const refreshedForExpiry = useRef(false);
  useEffect(() => {
    // A hold that ran out is released by Core; reload once to show it.
    if (holdExpired && !refreshedForExpiry.current) {
      refreshedForExpiry.current = true;
      fetchBookingHistory(true);
    }
    if (!holdExpired) refreshedForExpiry.current = false;
  }, [holdExpired, fetchBookingHistory]);

  // --- 6. HANDLERS ---

  const handlePageChange = (page) => {
    if (page >= 1 && page <= totalPages) setCurrentPage(page);
  };

  const handleLimitChange = (e) => {
    setLimit(parseInt(e.target.value));
    setCurrentPage(1);
  };

  const handleFilter = () => {
    setCurrentPage(1);
    fetchBookingHistory();
  };

  const handleReset = () => {
    setFilterStatus("all");
    setFilterCenter("all");
    setFilterSearch("");
    setFilterFrom("");
    setFilterTo("");
    setCurrentPage(1);
    setTimeout(() => {
      if (userId) {
        getBookingHistory(userId, { page: 1, limit: limit }).then((data) => {
          const mapped = (data.bookingHistory || []).map((item) => ({
            ...item,
            status: item.status,
            createdAt: item.createdAt || new Date().toISOString(),
          }));
          setHistory(mapped);
          setTotal(data.total || 0);
          setTotalPages(data.totalPages || 1);
        });
      }
    }, 0);
  };

  return (
    <div className="tab-content">
      <div className="section-title">
        <AppIcon className="history" />
        <h2>Lịch sử đặt sân</h2>
      </div>
      <div className="history-container">
        {/* FILTERS */}
        <div className="history-filters-enhanced">
          <div className="filters-header-enhanced">
            <div className="header-title">
              <AppIcon className="filter" />
              <h3>Bộ lọc tìm kiếm</h3>
            </div>
            <button
              className="reset-filters-btn-enhanced"
              onClick={handleReset}
            >
              <AppIcon className="redo-alt" />
              <span>Đặt lại</span>
            </button>
          </div>
          <div className="divider"></div>

          <div className="filters-body-enhanced">
            {/* Filter Status */}
            <div className="filter-section">
              <h4 className="filter-section-title">Tình trạng đặt sân</h4>
              <div className="status-filter-options">
                <label className="filter-chip">
                  <input
                    type="radio"
                    name="status"
                    value="all"
                    checked={filterStatus === "all"}
                    onChange={(e) => setFilterStatus(e.target.value)}
                  />
                  <span>Tất cả</span>
                </label>
                <label className="filter-chip success">
                  <input
                    type="radio"
                    name="status"
                    value="confirmed"
                    checked={filterStatus === "confirmed"}
                    onChange={(e) => setFilterStatus(e.target.value)}
                  />
                  <span>
                    <AppIcon className="check-circle" /> Đã xác nhận
                  </span>
                </label>
                <label className="filter-chip danger">
                  <input
                    type="radio"
                    name="status"
                    value="cancelled"
                    checked={filterStatus === "cancelled"}
                    onChange={(e) => setFilterStatus(e.target.value)}
                  />
                  <span>
                    <AppIcon className="times-circle" /> Đã hủy
                  </span>
                </label>
              </div>
            </div>

            {/* Filter Center */}
            <div className="filter-section">
              <h4 className="filter-section-title">Cơ sở</h4>
              <div className="select-wrapper">
                <select
                  className="filter-select-enhanced"
                  value={filterCenter}
                  onChange={(e) => setFilterCenter(e.target.value)}
                >
                  <option value="all">Tất cả cơ sở</option>
                  {centers.length > 0 ? (
                    centers.map((center) => (
                      <option key={center.centerId} value={center.centerId}>
                        {center.name}
                      </option>
                    ))
                  ) : (
                    <option disabled>Đang tải danh sách sân...</option>
                  )}
                </select>
                <AppIcon className="chevron-down select-arrow" />
              </div>
            </div>

            {/* Filter Date */}
            <div className="filter-section">
              <h4 className="filter-section-title">Khoảng thời gian</h4>
              <div className="date-range-picker">
                <div className="date-input-group">
                  <label>Từ:</label>
                  <div className="date-input-wrapper">
                    <AppIcon className="calendar-alt" />
                    <input
                      type="date"
                      className="date-input"
                      value={filterFrom}
                      onChange={(e) => setFilterFrom(e.target.value)}
                      max={filterTo || undefined}
                    />
                  </div>
                  <label>Đến:</label>
                  <div className="date-input-wrapper">
                    <AppIcon className="calendar-alt" />
                    <input
                      type="date"
                      className="date-input"
                      value={filterTo}
                      onChange={(e) => setFilterTo(e.target.value)}
                      min={filterFrom || undefined}
                    />
                  </div>
                </div>
                <div className="quick-date-options">
                  <button
                    className="quick-date-btn"
                    onClick={() => {
                      const today = new Date().toISOString().split("T")[0];
                      setFilterFrom(today);
                      setFilterTo(today);
                    }}
                  >
                    Hôm nay
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="divider"></div>
          <div className="filters-footer">
            <button
              className="apply-filter-btn-enhanced"
              onClick={handleFilter}
            >
              <AppIcon className="search" />
              <span>Tìm kiếm</span>
            </button>
          </div>
        </div>

        {/* RESULTS TABLE */}
        <div className="history-results">
          <div className="results-header">
            <div className="results-summary">
              <h3>Kết quả</h3>
              <span className="results-count">{total} lịch sử đặt sân</span>
            </div>
          </div>
          <div className="history-table-container">
            <table className="history-table">
              <thead>
                <tr>
                  <th>Mã đặt sân</th>
                  <th>Trạng thái</th>
                  <th>Cơ sở</th>
                  <th>Sân-Giờ</th>
                  <th>Ngày</th>
                  <th>Giá tiền</th>
                  <th>Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td
                      colSpan="7"
                      style={{ textAlign: "center", padding: "20px" }}
                    >
                      Đang tải dữ liệu...
                    </td>
                  </tr>
                ) : history.length > 0 ? (
                  history.map((booking) => (
                    <tr
                      key={booking.bookingId}
                      className={
                        booking.status === "cancelled" ? "cancelled-row" : ""
                      }
                    >
                      <td className="booking-id">#{booking.orderId}</td>
                      <td className="status-cell">
                        <span
                          className={`status-badge ${getStatusClass(booking.status)}`}
                        >
                          {getStatusText(booking.status)}
                        </span>
                        {booking.paymentStatus === "PAID" && (
                          <span className="status-badge status-completed">
                            Đã thanh toán
                          </span>
                        )}
                        {booking.passPost && PASS_BADGE[booking.passPost.status] && (
                          <span
                            className={`status-badge ${PASS_BADGE[booking.passPost.status].className}`}
                            data-testid="pass-status"
                          >
                            {PASS_BADGE[booking.passPost.status].label}
                            {booking.passPost.status === "ACTIVE" &&
                              ` · ${booking.passPost.interestCount} quan tâm`}
                          </span>
                        )}
                        {booking.status === "pending" && booking.expiresAt && (
                          <span
                            className={`countdown-text ${
                              remainingMs(booking.expiresAt, now) < URGENT_MS
                                ? "countdown-urgent"
                                : ""
                            }`}
                            role="timer"
                          >
                            {remainingMs(booking.expiresAt, now) > 0
                              ? `Giữ chỗ hết hạn sau ${formatRemaining(remainingMs(booking.expiresAt, now))}`
                              : "Giữ chỗ đã hết hạn"}
                          </span>
                        )}
                        {booking.paymentStatus === "UNPAID" &&
                          booking.pendingPayment &&
                          remainingMs(booking.pendingPayment.expiresAt, now) > 0 && (
                            <span
                              className={`countdown-text ${
                                remainingMs(booking.pendingPayment.expiresAt, now) < URGENT_MS
                                  ? "countdown-urgent"
                                  : ""
                              }`}
                              role="timer"
                            >
                              Link thanh toán hết hạn sau{" "}
                              {formatRemaining(remainingMs(booking.pendingPayment.expiresAt, now))}
                            </span>
                          )}
                      </td>
                      <td>{booking.center}</td>
                      <td>
                        {booking.court_time.split("\n").map((line, idx) => (
                          <React.Fragment key={idx}>
                            {line}
                            <br />
                          </React.Fragment>
                        ))}
                      </td>
                      <td>
                        {new Date(booking.date).toLocaleDateString("vi-VN")}
                      </td>
                      <td className="booking-price">
                        {booking.price.toLocaleString("vi-VN")} đ
                      </td>
                      <td>
                        <div className="action-buttons">
                          {booking.status === "pending" && (
                            <button
                              className="cancel-btn"
                              title="Hủy giữ chỗ"
                              onClick={() =>
                                promptAction("cancel", {
                                  bookingId: booking.bookingId,
                                  orderId: booking.orderId,
                                })
                              }
                            >
                              <AppIcon className="times" />
                            </button>
                          )}

                          {booking.passPost?.status === "ACTIVE" && (
                            <>
                              <button
                                className="action-btn-text view-pass-btn"
                                title="Xem tin trên Chợ Pass"
                                onClick={() =>
                                  navigate(
                                    `/pass-market?postId=${encodeURIComponent(booking.passPost.id)}`,
                                  )
                                }
                              >
                                <AppIcon className="eye" /> Xem tin
                              </button>
                              <button
                                className="action-btn-text unpass-btn"
                                title="Gỡ tin khỏi Chợ Pass"
                                onClick={() =>
                                  promptAction("cancel-pass", {
                                    postId: booking.passPost.id,
                                    orderId: booking.orderId,
                                  })
                                }
                              >
                                <AppIcon className="ban" /> Gỡ tin
                              </button>
                            </>
                          )}

                          {booking.status === "confirmed" &&
                            booking.passPost?.status !== "ACTIVE" &&
                            Date.parse(booking.startsAt) > Date.now() && (
                            <button
                              className="action-btn-text pass-btn"
                              title="Pass sân (Chuyển nhượng)"
                              onClick={() => promptAction("pass", booking)}
                            >
                              <AppIcon className="ticket-alt" /> Pass sân
                            </button>
                          )}

                          {booking.status === "confirmed" &&
                            booking.paymentStatus === "UNPAID" &&
                            Date.parse(booking.startsAt) > Date.now() &&
                            booking.pendingPayment &&
                            remainingMs(booking.pendingPayment.expiresAt, now) > 0 &&
                            onResumePay && (
                            <button
                              className="action-btn-text pay-btn"
                              title="Mở lại trang thanh toán PayOS đang chờ"
                              onClick={() => onResumePay(booking)}
                            >
                              <AppIcon className="credit-card" /> Tiếp tục thanh toán
                            </button>
                          )}

                          {booking.status === "confirmed" &&
                            booking.paymentStatus === "UNPAID" &&
                            Date.parse(booking.startsAt) > Date.now() &&
                            !(
                              booking.pendingPayment &&
                              remainingMs(booking.pendingPayment.expiresAt, now) > 0
                            ) &&
                            onPay && (
                            <button
                              className="action-btn-text pay-btn"
                              title="Thanh toán qua PayOS"
                              disabled={payingBookingId === booking.bookingId}
                              onClick={() => onPay(booking)}
                            >
                              <AppIcon className="credit-card" />
                              {payingBookingId === booking.bookingId
                                ? "Đang chuyển..."
                                : "Thanh toán"}
                            </button>
                          )}

                          {booking.status === "confirmed" &&
                            booking.paymentStatus === "UNPAID" &&
                            Date.parse(booking.startsAt) > Date.now() &&
                            onManualVietQr && (
                            <button
                              type="button"
                              className="action-btn-text pay-btn"
                              title="Chuyển khoản VietQR trực tiếp tới chủ sân"
                              onClick={() => onManualVietQr(booking)}
                            >
                              <AppIcon className="qrcode" /> Chuyển khoản VietQR
                            </button>
                          )}

                          {booking.paymentStatus === "PAID" &&
                            ["confirmed", "checked_in"].includes(
                              (booking.status || "").toLowerCase(),
                            ) && (
                            <button
                              type="button"
                              className="action-btn-text pay-btn"
                              title="Mở vé QR check-in tại quầy"
                              data-testid={`qr-ticket-button-${booking.bookingId}`}
                              onClick={() => setTicketTarget(booking)}
                            >
                              <AppIcon className="qrcode" /> Vé QR Check-in
                            </button>
                          )}

                          {(() => {
                            const statusLower = (booking.status || "").toLowerCase();
                            const endMs = Date.parse(booking.endsAt || booking.startsAt || "");
                            const eligible =
                              ["checked_in", "completed"].includes(statusLower) ||
                              (statusLower === "confirmed" &&
                                booking.paymentStatus === "PAID" &&
                                Number.isFinite(endMs) &&
                                endMs <= Date.now());
                            return eligible ? (
                              <button
                                type="button"
                                className="action-btn-text pass-btn"
                                title="Đánh giá cụm sân"
                                onClick={() => setReviewTarget(booking)}
                              >
                                Đánh giá
                              </button>
                            ) : null;
                          })()}

                          {(booking.status || "").toLowerCase() !==
                            "cancelled" && (
                            <button
                              type="button"
                              className="action-btn-text unpass-btn"
                              title="Báo cáo sự cố tới Ban Quản trị"
                              onClick={() => setDisputeTarget(booking)}
                            >
                              Báo cáo sự cố
                            </button>
                          )}

                          {(booking.status === "confirmed" &&
                            Date.parse(booking.endsAt) <= Date.now()) && (
                            <button
                              className="delete-btn"
                              title="Xóa"
                              onClick={() =>
                                promptAction("delete", {
                                  bookingId: booking.bookingId,
                                })
                              }
                            >
                              <AppIcon className="trash" />
                            </button>
                          )}

                          {booking.status === "cancelled" && (
                            <button
                              className="delete-btn"
                              title="Xóa"
                              onClick={() =>
                                promptAction("delete", {
                                  bookingId: booking.bookingId,
                                })
                              }
                            >
                              <AppIcon className="trash" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan="7"
                      style={{
                        textAlign: "center",
                        padding: "20px",
                        color: "#666",
                      }}
                    >
                      Không tìm thấy lịch sử đặt sân nào.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {soldPosts.length > 0 && (
            <div className="sold-pass-section" data-testid="sold-passes">
              <h4>
                <AppIcon className="exchange-alt" /> Sân đã pass cho người khác
              </h4>
              <p className="sold-pass-note">
                Các booking này đã chuyển sang người nhận nên không còn trong lịch sử của bạn.
              </p>
              <ul>
                {soldPosts.map((post) => (
                  <li key={post.id}>
                    <span className="status-badge status-pass-sold">Đã bán</span>
                    <span>
                      {post.bookingSnapshot?.centerName} · {formatDate(post.bookingSnapshot?.date)} ·{" "}
                      {(post.bookingSnapshot?.selections || [])
                        .map((s) => `${s.courtName} ${slotRanges(s.slots)}`)
                        .join("; ")}{" "}
                      · {formatVnd(post.resalePrice)}
                    </span>
                    <button
                      className="action-btn-text view-pass-btn"
                      onClick={() =>
                        navigate(`/pass-market?postId=${encodeURIComponent(post.id)}`)
                      }
                    >
                      <AppIcon className="eye" /> Xem tin
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* PAGINATION */}
          <div className="history-pagination">
            <div className="pagination-info">
              <span>
                Hiển thị {(currentPage - 1) * limit + 1}-
                {Math.min(currentPage * limit, total)} của {total} kết quả
              </span>
            </div>
            <div className="pagination-controls">
              <button
                className={`page-btn ${currentPage === 1 ? "disabled" : ""}`}
                onClick={() => handlePageChange(currentPage - 1)}
                disabled={currentPage === 1 || loading}
              >
                <AppIcon className="chevron-left" />
              </button>
              {Array.from({ length: totalPages }, (_, i) => i + 1).map(
                (page) => (
                  <button
                    key={page}
                    className={`page-btn ${currentPage === page ? "active" : ""}`}
                    onClick={() => handlePageChange(page)}
                    disabled={loading}
                  >
                    {page}
                  </button>
                ),
              )}
              <button
                className={`page-btn ${currentPage === totalPages ? "disabled" : ""}`}
                onClick={() => handlePageChange(currentPage + 1)}
                disabled={currentPage === totalPages || loading}
              >
                <AppIcon className="chevron-right" />
              </button>
            </div>
            <div className="pagination-options">
              <select
                className="per-page-select"
                value={limit}
                onChange={handleLimitChange}
                disabled={loading}
              >
                <option value="10">10 / trang</option>
                <option value="20">20 / trang</option>
                <option value="50">50 / trang</option>
              </select>
            </div>
          </div>
        </div>
      </div>

      {reviewTarget && (
        <BookingReviewModal
          bookingId={reviewTarget.bookingId}
          centerId={reviewTarget.centerId}
          centerName={reviewTarget.centerName || "Cụm sân"}
          onClose={() => setReviewTarget(null)}
          onSubmitted={fetchBookingHistory}
        />
      )}

      {disputeTarget && (
        <DisputeReportModal
          bookingId={disputeTarget.bookingId}
          centerId={disputeTarget.centerId}
          centerName={disputeTarget.centerName || "Cụm sân"}
          onClose={() => setDisputeTarget(null)}
        />
      )}

      {ticketTarget && (
        <CheckInTicketModal
          booking={ticketTarget}
          onClose={() => setTicketTarget(null)}
        />
      )}
    </div>
  );
};

export default HistoryTab;
