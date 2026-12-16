import React from "react";
import { Link } from "react-router-dom";
import "../styles/footer.css";
import { MessageSquare } from "lucide-react";
import { useChat } from "../chat/ChatContext.jsx";
import AppIcon from "./AppIcon.tsx";

const Footer = () => {
  const { openChat } = useChat() || { openChat: () => {} };

  const scrollToTop = () => {
    window.scrollTo({
      top: 0,
      behavior: "smooth",
    });
  };

  return (
    <>
      <footer className="site-footer">
        <div className="container">
          <div className="footer-content">
            <div className="footer-info">
              <div className="footer-logo">
                ĐẶT<span>SÂN</span>247
              </div>
              <div className="contact-info">
                <p>
                  <strong>Địa chỉ:</strong> Dịch Vọng Hậu, Cầu Giấy, Hà Nội
                </p>
                <p>
                  <strong>Hotline:</strong> 1900 1809
                </p>
                <p>
                  <strong>Email:</strong> 23021710@vnu.edu.vn
                </p>
              </div>
            </div>
            <div className="footer-about">
              <h3>Giới thiệu</h3>
              <p className="about-desc">
                Đặt sân 247 cung cấp các tiện ích thông minh giúp cho bạn tìm
                sân bãi và đặt sân một cách hiệu quả nhất.
              </p>
              <ul className="footer-links">
                <li>
                  <Link to="/my-bookings">Lịch đặt sân của tôi</Link>
                </li>

                <li>
                  <Link to="/booking-assistant">Trợ lý đặt sân</Link>
                </li>
                <li>
                  <Link to="/partner">Hợp tác chủ sân</Link>
                </li>
              </ul>
            </div>
            <div className="footer-categories">
              <h3>Khám phá</h3>
              <ul className="footer-links">
                <li>
                  <Link to="/centers">Sân tiêu chuẩn</Link>
                </li>
                <li>
                  <Link to="/centers">Sân thi đấu</Link>
                </li>
                <li>
                  <Link to="/pass-market">Chợ Pass sân</Link>
                </li>
                <li>
                  <Link to="/social-sessions">Giao lưu / Xé vé</Link>
                </li>
              </ul>
            </div>
          </div>
        </div>
        <div className="copyright">
          <div className="container">
            <p>
              © {new Date().getFullYear()} ĐẶT SÂN 247. Sự hài lòng của bạn là
              nhiệm vụ của chúng tôi.
            </p>
          </div>
        </div>
      </footer>

      <button
        type="button"
        onClick={openChat}
        className="chat-toggle-btn"
        aria-label="Trợ lý đặt sân"
        title="Trợ lý AI ĐẶT SÂN 247"
      >
        <MessageSquare size={24} />
      </button>

      <button onClick={scrollToTop} className="scroll-to-top">
        <AppIcon className="arrow-up" />
      </button>
    </>
  );
};

export default Footer;
