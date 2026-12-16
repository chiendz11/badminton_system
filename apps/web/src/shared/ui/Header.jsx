import React, { useState, useEffect, useContext } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Sparkles, LogOut, UserRound } from "lucide-react";
import "../styles/header.css";
import LoginModal from "./LoginModal.jsx";
import NotificationBell from "./NotificationBell.jsx";
import { login } from "../api/auth.js";

import { SessionContext } from "../session/SessionContext.jsx";
import { useChat } from "../chat/ChatContext.jsx";
import http from "../api/http.js";
import AppIcon from "./AppIcon.tsx";

/** Same name as features/social/unreadMessages.js SOCIAL_UNREAD_EVENT (shared cannot import features). */
export const SOCIAL_UNREAD_EVENT = "badminton:social-unread";
export const UNREAD_POLL_MS = 60_000;

const hasToken = () => Boolean(window.__BADMINTON_SESSION__?.accessToken);

/**
 * Unread messages for the "Tin nhắn" badge: GET /api/social/conversations/unread-count
 * on mount, every 60 s while the tab is visible, and whenever the chat page
 * (which owns the /social socket) signals newMessage/readReceipt.
 */
function useUnreadMessages(enabled) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled || !hasToken()) {
      setCount(0);
      return undefined;
    }
    let alive = true;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight || !hasToken()) return;
      inFlight = true;
      try {
        const { data } = await http.get("/api/social/conversations/unread-count", { skipRefresh: true });
        if (alive && Number.isInteger(data?.unreadCount)) setCount(data.unreadCount);
      } catch {
        // Keep the last value; the next poll or event retries.
      } finally {
        inFlight = false;
      }
    };
    void refresh();
    const timer = setInterval(() => {
      if (!document.hidden) void refresh();
    }, UNREAD_POLL_MS);
    window.addEventListener(SOCIAL_UNREAD_EVENT, refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener(SOCIAL_UNREAD_EVENT, refresh);
    };
  }, [enabled]);
  return count;
}

const Header = () => {
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const { pathname, search, hash, state } = useLocation();
  const openLogin = state?.openLogin === true;
  const [isLoginOpen, setIsLoginOpen] = useState(openLogin);

  const { user, loading, updateSession, logout } =
    useContext(SessionContext) || {};
  const { openChat } = useChat();
  const unreadMessages = useUnreadMessages(Boolean(user));
  const navigate = useNavigate();

  useEffect(() => {
    if (!openLogin) return;
    // Pages that need a session (Chợ Pass, Tin nhắn...) ask for login this way
    // while the Header is already mounted.
    setIsLoginOpen(true);
    navigate({ pathname, search, hash }, { replace: true, state: null });
  }, [openLogin, navigate, pathname, search, hash]);

  const DEFAULT_AVATAR_URL = "/default-avatar.svg";

  const getAvatarImagePath = (path) => {
    if (path && path.trim() !== "") {
      return path;
    }
    return DEFAULT_AVATAR_URL;
  };

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 50);
    };
    window.addEventListener("scroll", handleScroll);
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const closeMenu = () => {
    setIsMobileMenuOpen(false);
  };

  const handleLogin = async (credentials) => {
    const session = await login(credentials);
    if (updateSession) {
      updateSession(session);
    }
  };

  const isNavActive = (targetPath) => {
    if (targetPath === "/") return pathname === "/";
    if (targetPath === "/centers") {
      return (
        pathname === "/centers" ||
        (pathname.startsWith("/booking") && !pathname.startsWith("/booking-assistant"))
      );
    }
    return pathname === targetPath || pathname.startsWith(`${targetPath}/`);
  };

  const getNavLinkClass = (active) =>
    `hover:text-yellow-300 transition-colors whitespace-nowrap px-2.5 py-2 block text-[14.5px] rounded-lg ${
      active
        ? "nav-link-active bg-white/15 text-yellow-300 font-semibold"
        : "font-medium"
    }`;

  if (loading) {
    return <div>Đang tải...</div>;
  }

  return (
    <>
      <header className={isScrolled ? "scrolled" : ""}>
        <div className="container header-container flex items-center justify-between">
          {/* LOGO & AI QUICK LAUNCH ICON (AWS Console style) */}
          <div className="flex items-center gap-2.5 flex-shrink-0">
            <Link to="/" className="logo flex-shrink-0">
              <div className="logo-icon">
                <AppIcon className="table-tennis" />
              </div>
              ĐẶT<span>SÂN</span>247
            </Link>

            {/* Amazon Q style AI icon button as highlighted in the user image */}
            <button
              onClick={openChat}
              className="flex items-center justify-center w-8 h-8 rounded-xl bg-gradient-to-tr from-purple-600 via-indigo-600 to-emerald-400 p-0.5 shadow-md hover:scale-105 active:scale-95 transition-transform flex-shrink-0"
              title="Mở Trợ lý AI ĐẶT SÂN 247 (Amazon Q style)"
              aria-label="Trợ lý AI ĐẶT SÂN 247"
            >
              <div className="w-full h-full bg-slate-950 rounded-[10px] flex items-center justify-center">
                <Sparkles size={15} className="text-emerald-400" />
              </div>
            </button>
          </div>

          <div className="header-right flex items-center">
            {/* MOBILE TOGGLE */}
            <button
              className={`mobile-menu-toggle ${isMobileMenuOpen ? "active" : ""}`}
              onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            >
              <span></span>
              <span></span>
              <span></span>
            </button>

            {/* NAVIGATION MENU */}
            <nav className={isMobileMenuOpen ? "active" : ""}>
              <ul className="header-links flex items-center gap-1 xl:gap-2">
                <li>
                  <Link
                    to="/"
                    onClick={closeMenu}
                    aria-current={isNavActive("/") ? "page" : undefined}
                    className={getNavLinkClass(isNavActive("/"))}
                  >
                    Trang Chủ
                  </Link>
                </li>
                <li>
                  <Link
                    to="/centers"
                    onClick={closeMenu}
                    aria-current={isNavActive("/centers") ? "page" : undefined}
                    className={getNavLinkClass(isNavActive("/centers"))}
                  >
                    Đặt Sân
                  </Link>
                </li>

                <li>
                  <Link
                    to="/booking-assistant"
                    onClick={(e) => {
                      closeMenu();
                      if (!user) {
                        e.preventDefault();
                        openChat();
                      }
                    }}
                    aria-current={isNavActive("/booking-assistant") ? "page" : undefined}
                    className={getNavLinkClass(isNavActive("/booking-assistant"))}
                  >
                    Trợ lý đặt sân
                  </Link>
                </li>

                <li>
                  <Link
                    to="/pass-market"
                    onClick={closeMenu}
                    aria-current={isNavActive("/pass-market") ? "page" : undefined}
                    className={getNavLinkClass(isNavActive("/pass-market"))}
                  >
                    Chợ Pass
                  </Link>
                </li>

                <li>
                  <Link
                    to="/social-sessions"
                    onClick={closeMenu}
                    aria-current={isNavActive("/social-sessions") ? "page" : undefined}
                    className={getNavLinkClass(isNavActive("/social-sessions"))}
                  >
                    Giao lưu
                  </Link>
                </li>

                <li>
                  <Link
                    to="/partner"
                    onClick={closeMenu}
                    aria-current={isNavActive("/partner") ? "page" : undefined}
                    className={getNavLinkClass(isNavActive("/partner"))}
                  >
                    Hợp tác chủ sân
                  </Link>
                </li>

                {user && (
                  <li>
                    <Link
                      to="/messages"
                      onClick={closeMenu}
                      aria-current={isNavActive("/messages") ? "page" : undefined}
                      className={`${getNavLinkClass(isNavActive("/messages"))} relative`}
                      aria-label={
                        unreadMessages > 0
                          ? `Tin nhắn, ${unreadMessages} tin chưa đọc`
                          : undefined
                      }
                    >
                      Tin nhắn
                      {unreadMessages > 0 && (
                        <span
                          aria-hidden="true"
                          data-testid="messages-unread-badge"
                          className="absolute -top-1 -right-2 min-w-[1.25rem] h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-bold leading-5 text-center"
                        >
                          {unreadMessages > 99 ? "99+" : unreadMessages}
                        </span>
                      )}
                    </Link>
                  </li>
                )}

                {user && (
                  <li>
                    <NotificationBell enabled={Boolean(user)} onNavigate={closeMenu} />
                  </li>
                )}

                {/* --- PHẦN NÚT THÔNG BÁO & USER --- */}
                {user ? (
                  <li className="relative ml-2">
                    <div className="relative inline-block group">
                      <button
                        onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                        className="flex items-center border border-white text-white rounded-md px-3 py-1 hover:bg-white hover:bg-opacity-20 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <img
                          src={getAvatarImagePath(user?.avatarUrl || user?.avatar_url)}
                          alt="Avatar"
                          className="w-8 h-8 rounded object-cover mr-2"
                          style={{
                            border: `2px solid #FCD34D`,
                            transition: "all 0.3s",
                          }}
                          onError={(e) => {
                            e.target.onerror = null;
                            e.target.src = DEFAULT_AVATAR_URL;
                          }}
                        />
                        <span className="text-base font-medium max-w-[150px] truncate">
                          {user.name}
                        </span>
                        <AppIcon className="chevron-down text-sm ml-2" />
                      </button>

                      {isDropdownOpen && (
                        <div className="absolute right-0 mt-2 w-52 bg-white rounded-xl shadow-2xl z-50 transition-all duration-200 overflow-hidden border border-gray-100">
                          <Link
                            to="/profile"
                            onClick={() => {
                              setIsDropdownOpen(false);
                              closeMenu();
                            }}
                            className="flex items-center gap-3 w-full px-4 py-3 text-left text-gray-800 text-sm hover:bg-gray-50 transition-colors font-medium border-b border-gray-100 cursor-pointer"
                          >
                            <UserRound size={16} className="text-gray-500" />
                            <span>Hồ sơ cá nhân</span>
                          </Link>
                          <button
                            onClick={() => {
                              setIsDropdownOpen(false);
                              navigate("/my-bookings");
                            }}
                            className="flex items-center gap-3 w-full px-4 py-3 text-left text-gray-800 text-sm hover:bg-gray-50 transition-colors font-medium border-b border-gray-100 cursor-pointer"
                          >
                            <AppIcon className="user text-base text-gray-500" />
                            <span>Lịch đặt sân của tôi</span>
                          </button>

                          <button
                            onClick={() => {
                              setIsDropdownOpen(false);
                              openChat();
                            }}
                            className="flex items-center gap-3 w-full px-4 py-3 text-left text-emerald-700 text-sm hover:bg-emerald-50 transition-colors font-medium border-b border-gray-100 cursor-pointer"
                          >
                            <Sparkles size={16} />
                            <span>Mở Trợ lý AI</span>
                          </button>

                          <button
                            onClick={() => {
                              setIsDropdownOpen(false);
                              if (logout) logout();
                            }}
                            className="flex items-center gap-3 w-full px-4 py-3 text-left text-red-600 text-sm hover:bg-red-50 transition-colors font-medium cursor-pointer"
                          >
                            <LogOut size={16} />
                            <span>Đăng xuất</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                ) : (
                  <li>
                    <button
                      type="button"
                      className="header-login-button cursor-pointer"
                      onClick={() => {
                        closeMenu();
                        setIsLoginOpen(true);
                      }}
                    >
                      <AppIcon className="user" aria-hidden="true" />
                      Đăng nhập
                    </button>
                  </li>
                )}
              </ul>
            </nav>
          </div>
        </div>
      </header>
      <LoginModal
        isOpen={isLoginOpen}
        onClose={() => setIsLoginOpen(false)}
        onSubmit={handleLogin}
      />
    </>
  );
};

export default Header;
