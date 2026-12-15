import { useContext } from "react";
import { SessionContext } from "../session/SessionContext.jsx";

/** Chặn trang theo vai trò ở phía giao diện (backend vẫn là nơi quyết định cuối cùng). */
export default function RoleGate({ roles, children }) {
  const { admin } = useContext(SessionContext) || {};
  if (!admin || !roles.includes(admin.role)) {
    return (
      <p role="alert" className="p-6 text-red-700">
        Bạn không có quyền truy cập chức năng này.
      </p>
    );
  }
  return children;
}
