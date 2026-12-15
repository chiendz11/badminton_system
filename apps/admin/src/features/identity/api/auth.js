import http from "../../../shared/api/http.js";
export {
  logoutSession,
  refreshSession,
} from "../../../shared/api/auth.js";

export async function login(credentials) {
  const { data } = await http.post(
    "/api/auth/login",
    { ...credentials, portal: "admin" },
    {
      skipAuth: true,
      skipRefresh: true,
    },
  );
  return data;
}

export async function changePassword({ currentPassword, newPassword }) {
  const { data } = await http.post("/api/auth/change-password", {
    currentPassword,
    newPassword,
  });
  return data;
}
