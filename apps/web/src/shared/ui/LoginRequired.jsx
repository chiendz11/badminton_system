import React from "react";
import { useLocation, useNavigate } from "react-router-dom";
import AppIcon from "./AppIcon.tsx";

// Asks the Header to open its login modal (Header reads location.state.openLogin).
export function useLoginPrompt() {
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  return () =>
    navigate({ pathname, search, hash }, { replace: true, state: { openLogin: true } });
}

export default function LoginRequired({ message = "Vui lòng đăng nhập để tiếp tục." }) {
  const promptLogin = useLoginPrompt();
  return (
    <div className="text-center py-16 bg-white rounded-xl border-2 border-dashed border-gray-200">
      <AppIcon className="user-lock text-5xl text-gray-300 mb-4" aria-hidden="true" />
      <p className="text-gray-600 font-medium mb-4">{message}</p>
      <button
        type="button"
        onClick={promptLogin}
        className="bg-green-600 hover:bg-green-700 text-white font-bold px-5 py-2 rounded-lg"
      >
        Đăng nhập
      </button>
    </div>
  );
}
