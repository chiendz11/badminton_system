import React, { useContext, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { ROLES } from "../../../shared/constants/roles.js";
import { Sparkles } from "lucide-react";
import { useChat } from "../../../shared/chat/ChatContext.jsx";

// IMPORT LOADING SPINNER
import LoadingSpinner from "../../../shared/ui/LoadingSpinner.jsx";

// IMPORT ICONS
import {
  Activity as MdOutlineSportsSoccer,
  LayoutDashboard as MdOutlineSpaceDashboard,
  Receipt as MdReceipt,
  Calendar as MdCalendarToday,
  Building2 as MdBusiness,
  CalendarPlus as MdEvent,
  Flag as MdReportProblem,
  ClipboardCheck as MdFactCheck,
  Gavel as MdGavel,
  ShoppingCart,
  Package,
  Wallet,
} from "lucide-react";

// --- Hàm getFeatureIcon và các hằng số màu sắc (GIỮ NGUYÊN) ---
const getFeatureIcon = (title) => {
  switch (title) {
    case "Xem trạng thái sân":
      return <MdOutlineSpaceDashboard size={30} />;
    case "Quản lý trung tâm":
      return <MdBusiness size={30} />;
    case "Quản lý Đơn hàng/Hóa đơn":
      return <MdReceipt size={30} />;
    case "Tạo Lịch cố định":
      return <MdCalendarToday size={30} />;
    case "Đề xuất sự kiện":
      return <MdEvent size={30} />;
    case "Báo cáo đánh giá":
      return <MdReportProblem size={30} />;
    case "Duyệt tin tức":
      return <MdFactCheck size={30} />;
    case "Kiểm duyệt đánh giá":
      return <MdGavel size={30} />;
    case "POS & Giao ca":
      return <ShoppingCart size={30} />;
    case "Kho hàng":
      return <Package size={30} />;
    case "Sổ quỹ & Lợi nhuận":
      return <Wallet size={30} />;
    default:
      return <MdOutlineSportsSoccer size={30} />;
  }
};

const DEFAULT_AVATAR_URL = "/default-avatar.svg";

// --- Logic xử lý Avatar ---

// Backend (UserService/Storage) luôn trả về URL đầy đủ.
// 💡 SỬA LOGIC HIỂN THỊ:
const getAvatarImagePath = (path) => {
  // Nếu path có giá trị (khác null/undefined/empty) -> Dùng path
  if (path && path.trim() !== "") {
    return path;
  }
  // Nếu path là null -> Trả về ảnh mặc định
  return DEFAULT_AVATAR_URL;
};

const PRIMARY_COLOR = "#10B981";
const BACKGROUND_COLOR = "#F0FFF4";
const CARD_BG_COLOR = "#FFFFFF";
const TEXT_COLOR = "#1F2937";

const featureCardStyle = {
  background: CARD_BG_COLOR,
  padding: "35px 25px",
  borderRadius: "16px",
  cursor: "pointer",
  color: TEXT_COLOR,
  boxShadow: "0 8px 16px rgba(16, 185, 129, 0.1)",
  transition: "all 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
  border: "1px solid #E5E7EB",
  textAlign: "center",
};

const DashboardAdmin = () => {
  const navigate = useNavigate();
  const { admin } = useContext(SessionContext);
  const { openChat } = useChat();

  const [isNavigating, setIsNavigating] = useState(false);

  // Hàm wrapper để chuyển trang
  const handleNavigate = (path) => {
    setIsNavigating(true);
    setTimeout(() => {
      navigate(path);
    }, 50);
  };

  // 💡 FIX LỖI LOOP: Đưa danh sách vào trong useMemo và tối ưu dependency
  const featuresToShow = useMemo(() => {
    // Định nghĩa danh sách feature ngay trong useMemo để không bị tạo lại mỗi lần render
    // Dùng đường dẫn tĩnh (path) thay vì hàm (onClick) để tránh phụ thuộc vào navigate
    const allFeatures = [
      {
        title: "Xem trạng thái sân",
        path: "/center-status",
        roles: ["super_admin", "center_manager"],
      },
      {
        title: "Quản lý trung tâm",
        path: "/center-management",
        roles: ["super_admin", "center_manager"],
      },
      {
        title: "Quản lý Đơn hàng/Hóa đơn",
        path: "/admin-bill-list",
        roles: ["super_admin", "center_manager"],
      },
      {
        title: "Tạo Lịch cố định",
        path: "/create-fixed-booking",
        roles: ["super_admin", "center_manager"],
      },
      {
        title: "Đề xuất sự kiện",
        path: "/news-proposals",
        roles: ["center_manager"],
      },
      {
        title: "Báo cáo đánh giá",
        path: "/review-reports",
        roles: ["center_manager"],
      },
      {
        title: "Duyệt tin tức",
        path: "/news-approval",
        roles: ["super_admin"],
      },
      {
        title: "Kiểm duyệt đánh giá",
        path: "/review-moderation",
        roles: ["super_admin"],
      },
      {
        title: "POS & Giao ca",
        path: "/pos",
        roles: ["center_manager", "staff"],
      },
      {
        title: "Kho hàng",
        path: "/inventory",
        roles: ["center_manager", "super_admin"],
      },
      {
        title: "Sổ quỹ & Lợi nhuận",
        path: "/cashbook",
        roles: ["center_manager", "super_admin"],
      },
    ];

    return admin?.role
      ? allFeatures.filter((feature) => feature.roles.includes(admin.role))
      : allFeatures;

    // 💡 QUAN TRỌNG: Chỉ phụ thuộc vào admin.role (primitive value).
    // Tránh dùng [admin] vì object admin có thể thay đổi reference gây loop.
  }, [admin?.role]);

  return (
    <div
      style={{
        padding: "20px 40px",
        fontFamily: "var(--font-sans)",
        background: BACKGROUND_COLOR,
        minHeight: "100vh",
        color: TEXT_COLOR,
      }}
    >
      {isNavigating && <LoadingSpinner fullPage={true} color={PRIMARY_COLOR} />}

      <header
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          marginBottom: "40px",
          background: CARD_BG_COLOR,
          borderRadius: "12px",
          padding: "20px 30px",
          boxShadow: "0 4px 10px rgba(0,0,0,0.05)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center" }}>
          <img
            src={getAvatarImagePath(admin?.avatar_url)}
            alt="avatar"
            style={{
              width: 70,
              height: 70,
              borderRadius: "20%",
              objectFit: "cover",
              marginRight: "15px",
              border: `3px solid ${PRIMARY_COLOR}`,
            }}
          />
          <div>
            <p
              style={{
                margin: 0,
                fontSize: "0.85em",
                color: "#6B7280",
                fontWeight: "500",
              }}
            >
              {admin?.role === ROLES.SUPER_ADMIN
                ? "QUẢN LÝ HỆ THỐNG"
                : "QUẢN LÝ TRUNG TÂM"}
            </p>
            <h1
              style={{
                fontSize: "2em",
                fontWeight: "800",
                margin: 0,
                color: PRIMARY_COLOR,
                letterSpacing: "-0.5px",
              }}
            >
              {admin?.name || "Admin"}
            </h1>
          </div>
        </div>

        {/* Amazon Q style AI Launch Button (AWS Console Header style) */}
        <button
          type="button"
          onClick={openChat}
          className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-emerald-400 p-0.5 shadow-md hover:scale-105 active:scale-95 transition-all text-white text-sm font-semibold"
          title="Mở Trợ lý AI (Amazon Q style)"
          aria-label="Trợ lý AI ĐẶT SÂN 247"
        >
          <div className="w-full h-full bg-slate-950 px-3 py-1.5 rounded-[10px] flex items-center gap-2">
            <Sparkles size={16} className="text-emerald-400" />
            <span className="text-slate-100 text-xs font-medium">Trợ lý AI</span>
          </div>
        </button>
      </header>

      <h2
        style={{
          fontSize: "1.6em",
          marginBottom: "25px",
          color: TEXT_COLOR,
          fontWeight: "700",
        }}
      >
        <MdOutlineSportsSoccer
          style={{ color: PRIMARY_COLOR, marginRight: "10px" }}
          size={24}
        />
        Các Tính Năng Quản Trị
      </h2>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
          gap: "25px",
        }}
      >
        {featuresToShow.map((item, index) => (
          <div
            key={index}
            // 💡 Thay đổi: Truyền path thay vì hàm
            onClick={() => handleNavigate(item.path)}
            style={featureCardStyle}
            onMouseEnter={(e) => {
              e.currentTarget.style.transform = "translateY(-8px)";
              e.currentTarget.style.boxShadow = `0 15px 30px rgba(16, 185, 129, 0.2)`;
              e.currentTarget.style.border = `1px solid ${PRIMARY_COLOR}`;
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.transform = "translateY(0)";
              e.currentTarget.style.boxShadow =
                "0 8px 16px rgba(16, 185, 129, 0.1)";
              e.currentTarget.style.border = "1px solid #E5E7EB";
            }}
          >
            <div
              style={{
                color: CARD_BG_COLOR,
                marginBottom: "15px",
                background: PRIMARY_COLOR,
                width: "60px",
                height: "60px",
                borderRadius: "50%",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: `0 4px 8px rgba(16, 185, 129, 0.4)`,
              }}
            >
              {getFeatureIcon(item.title)}
            </div>
            <h3
              style={{
                fontSize: "1.3em",
                fontWeight: "700",
                margin: "15px 0 5px 0",
                color: TEXT_COLOR,
              }}
            >
              {item.title}
            </h3>
            <p style={{ fontSize: "0.9em", color: "#6B7280", margin: 0 }}>
              Quản lý {item.title.toLowerCase().replace("quản lý", "").trim()}{" "}
              của hệ thống.
            </p>
          </div>
        ))}
      </div>

      <footer
        style={{
          marginTop: "50px",
          textAlign: "center",
          fontSize: "0.85em",
          color: "#9CA3AF",
        }}
      >
        <p style={{ margin: "5px 0" }}>
          Hệ thống Quản lý Sân Cầu/Bóng - Powered by SportTech
        </p>
        <p style={{ margin: "5px 0" }}>
          Phiên bản{" "}
          {admin?.role === ROLES.SUPER_ADMIN ? "Toàn quyền" : "Trung tâm"}
        </p>
      </footer>
    </div>
  );
};

export default DashboardAdmin;
