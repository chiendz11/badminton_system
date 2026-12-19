import React, { useContext } from "react";
import RealLoginModal from "../../../shared/ui/LoginModal.jsx";
import { login } from "../../../shared/api/auth.js";
import { SessionContext } from "../../../shared/session/SessionContext.jsx";
import { useChat } from "../context/ChatContext.jsx";

export default function LoginModal() {
  const { isLoginModalOpen, closeLoginModal, setIsChatOpen } = useChat();
  const { updateSession } = useContext(SessionContext) || {};

  const handleSubmit = async (credentials) => {
    const session = await login(credentials);
    if (updateSession) {
      updateSession(session);
    }
    setIsChatOpen(true);
  };

  return (
    <RealLoginModal
      isOpen={isLoginModalOpen}
      onClose={closeLoginModal}
      onSubmit={handleSubmit}
    />
  );
}

