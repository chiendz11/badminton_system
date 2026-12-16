const EXACT_TRANSLATIONS: Array<[RegExp, string]> = [
  [/Invalid username or password/i, "Email hoặc mật khẩu không đúng."],
  [/Account is disabled/i, "Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên."],
  [/Account is temporarily disabled/i, "Tài khoản tạm thời bị khóa do đăng nhập sai nhiều lần."],
  [/Email already exists/i, "Email này đã được đăng ký. Vui lòng đăng nhập."],
  [/Username already exists/i, "Tên đăng nhập hoặc email này đã tồn tại."],
  [/Please specify (?:username|email)/i, "Vui lòng nhập email hợp lệ."],
  [/Invalid email/i, "Địa chỉ email không hợp lệ."],
  [/Password confirmation doesn't match/i, "Mật khẩu xác nhận không khớp."],
  [/Please specify password/i, "Vui lòng nhập mật khẩu."],
  [/You should receive an email shortly with further instructions/i, "Nếu email tồn tại trong hệ thống, hướng dẫn đặt lại mật khẩu đã được gửi tới hộp thư của bạn."],
  [/You need to change your password/i, "Bạn cần đổi mật khẩu cho lần đăng nhập đầu tiên."],
  [/You need to verify your email address/i, "Vui lòng xác minh địa chỉ email để kích hoạt tài khoản."],
  [/An email with instructions to verify your email address has been sent/i, "Thư xác minh email đã được gửi tới hộp thư của bạn."],
  [/Your account has been updated/i, "Tài khoản của bạn đã được cập nhật thành công."],
  [/Action expired/i, "Phiên thao tác đã hết hạn. Vui lòng thử lại."],
  [/Invalid code/i, "Liên kết xác thực không hợp lệ hoặc đã hết hạn."],
];

export function translateKcMessage(raw: string | undefined): string {
  if (!raw) return "";
  const stripped = raw.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  for (const [pattern, vi] of EXACT_TRANSLATIONS) {
    if (pattern.test(stripped)) {
      return vi;
    }
  }
  return stripped;
}
