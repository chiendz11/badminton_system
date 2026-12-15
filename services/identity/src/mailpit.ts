import type { UserRole } from "./management";

export type MailpitConfig = { origin: URL; verificationPage: URL };

async function deliver(
  config: MailpitConfig,
  request: typeof fetch,
  email: string,
  subject: string,
  text: string,
) {
  try {
    const response = await request(new URL("/api/v1/send", config.origin), {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(5000),
      body: JSON.stringify({
        From: { Email: "noreply@badminton.local", Name: "Badminton System" },
        To: [{ Email: email }],
        Subject: subject,
        Text: text,
      }),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

export function mailpitSender(
  config: MailpitConfig,
  request: typeof fetch = fetch,
) {
  return async (email: string, token: string): Promise<boolean> => {
    const link = new URL(config.verificationPage);
    link.hash = new URLSearchParams({ token }).toString();
    return deliver(
      config,
      request,
      email,
      "Xác minh email đăng ký Badminton System",
      [
        "Mở đường dẫn sau để xác minh địa chỉ email của bạn.",
        link.href,
        "Đường dẫn có hiệu lực trong 24 giờ.",
      ].join("\n\n"),
    );
  };
}

export function mailpitPasswordResetSender(
  config: MailpitConfig,
  request: typeof fetch = fetch,
) {
  return async (email: string, token: string): Promise<boolean> => {
    const link = new URL("/reset-password", config.verificationPage.origin);
    link.hash = new URLSearchParams({ token }).toString();
    return deliver(
      config,
      request,
      email,
      "Đặt lại mật khẩu tài khoản Badminton System",
      [
        "Mở đường dẫn sau để đặt lại mật khẩu cho tài khoản của bạn.",
        link.href,
        "Đường dẫn có hiệu lực trong 30 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.",
      ].join("\n\n"),
    );
  };
}

export function mailpitRoleNotice(
  config: MailpitConfig,
  request: typeof fetch = fetch,
) {
  return (email: string, role: UserRole, reason: string) =>
    deliver(
      config,
      request,
      email,
      "Thông báo chuẩn bị thu hồi quyền quản lý trung tâm",
      [
        "Nền tảng chuẩn bị xử lý việc thay đổi vai trò tài khoản của bạn.",
        "Vai trò được yêu cầu: " + role,
        "Lý do: " + reason,
        "Khi yêu cầu được thực hiện thành công, phiên đăng nhập và quyền quản lý trung tâm sẽ được thu hồi.",
        "Nền tảng sẽ phụ trách xử lý tạm thời cho đến khi bàn giao quản lý mới.",
        "Vui lòng liên hệ bộ phận vận hành nền tảng để được giải đáp.",
      ].join("\n\n"),
    );
}
