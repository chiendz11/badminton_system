import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  type OnModuleDestroy,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  createCachedIdentityLookup,
  createRedisIdentityCache,
  readIdentityAccount,
  configuredM2m,
  createM2mTokenClient,
  M2M_AUDIENCES,
  M2M_SCOPES,
  IdentityLookupError,
  type IdentityAccount,
  type IdentityCache,
} from "@badminton/auth-contracts";
import { Telemetry } from "../../common/observability/telemetry";

@Injectable()
export class IdentityClientService implements OnModuleDestroy {
  private readonly getIdentityToken?: () => Promise<string>;
  private readonly cache?: IdentityCache;
  private readonly cachedLookup: (userId: string) => Promise<IdentityAccount>;

  constructor(@Inject(Telemetry) private readonly telemetry: Telemetry) {
    const credentials = configuredM2m(process.env);
    if (credentials)
      this.getIdentityToken = createM2mTokenClient(
        credentials, M2M_AUDIENCES.identity, M2M_SCOPES.identityUsersRead,
      );
    const redisUrl = process.env.REDIS_URL?.trim();
    if (redisUrl) {
      this.cache = createRedisIdentityCache(redisUrl);
    }
    const ttlRaw = Number(process.env.IDENTITY_CACHE_TTL_SECONDS || 120);
    const ttlSeconds = Number.isInteger(ttlRaw) && ttlRaw >= 5 ? ttlRaw : 120;
    this.cachedLookup = createCachedIdentityLookup(
      this.cache,
      (userId) =>
        readIdentityAccount(
          userId,
          process.env.IDENTITY_INTERNAL_URL,
          this.getIdentityToken,
        ),
      { ttlSeconds },
    );
  }

  async onModuleDestroy() {
    await this.cache?.close?.();
  }

  async account(userId: string): Promise<IdentityAccount> {
    try {
      return await this.cachedLookup(userId);
    } catch (error) {
      if (error instanceof IdentityLookupError && error.status === 401)
        throw new UnauthorizedException("Tài khoản không tồn tại");
      this.telemetry.logger.warn("identity.internal_lookup.unavailable");
      throw new ServiceUnavailableException(
        "Không thể xác minh tài khoản với Identity",
      );
    }
  }

  async assertManageableUser(managerId: string): Promise<IdentityAccount> {
    let user: IdentityAccount;
    try {
      user = await this.account(managerId);
    } catch (error) {
      if (error instanceof UnauthorizedException)
        throw new BadRequestException("Tài khoản quản lý không tồn tại");
      throw error;
    }
    if (!user.isActive || !user.isVerified || user.role !== "center_manager") {
      throw new BadRequestException(
        "Quản lý phải là center_manager đang hoạt động và đã xác minh email",
      );
    }
    return user;
  }

  private identityBaseUrl(): string {
    const raw = process.env.IDENTITY_INTERNAL_URL?.trim();
    if (!raw) {
      throw new ServiceUnavailableException(
        "Chưa cấu hình kết nối Identity service",
      );
    }
    return raw.replace(/\/+$/, "");
  }

  async provisionPartnerManager(
    authorization: string | undefined,
    input: {
      email: string;
      name: string;
      phone?: string | null;
      centerId: string;
    },
    requestId?: string,
  ): Promise<{
    user: {
      userId: string;
      email: string;
      name: string;
      phone: string | null;
      role: string;
      authVersion: number;
      mustChangePassword?: boolean;
      managedCenterIds?: string[];
    };
    temporaryPassword: string | null;
    created: boolean;
  }> {
    if (!authorization) {
      throw new ForbiddenException("Thiếu token xác thực quản trị");
    }
    const baseUrl = this.identityBaseUrl();
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/v1/partners/provision`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authorization,
          ...(requestId ? { "X-Request-Id": requestId } : {}),
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      this.telemetry.logger.warn("identity.partner_provision.unavailable");
      throw new ServiceUnavailableException(
        "Không thể kết nối Identity để cấp tài khoản đối tác",
      );
    }
    const payload = (await response.json().catch(() => ({}))) as {
      message?: string;
    };
    if (response.status === 409) {
      throw new ConflictException(
        payload.message || "Email đối tác đang xung đột với tài khoản khác",
      );
    }
    if (response.status === 400) {
      throw new BadRequestException(
        payload.message || "Thông tin cấp tài khoản đối tác không hợp lệ",
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new ForbiddenException(
        payload.message || "Không có quyền cấp tài khoản đối tác",
      );
    }
    if (!response.ok) {
      throw new ServiceUnavailableException(
        payload.message || "Identity không phản hồi hợp lệ",
      );
    }
    return payload as Awaited<
      ReturnType<IdentityClientService["provisionPartnerManager"]>
    >;
  }

  async assignCenterManager(
    authorization: string | undefined,
    input: { userId: string; centerId: string; active: boolean },
    requestId?: string,
  ): Promise<void> {
    if (!authorization) {
      throw new ForbiddenException("Thiếu token xác thực quản trị");
    }
    const baseUrl = this.identityBaseUrl();
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/v1/center-assignments`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: authorization,
          ...(requestId ? { "X-Request-Id": requestId } : {}),
        },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      this.telemetry.logger.warn("identity.center_assignment.unavailable");
      throw new ServiceUnavailableException(
        "Không thể kết nối Identity để gán quyền chi nhánh",
      );
    }
    if (response.status === 409 || response.status === 400) {
      const payload = (await response.json().catch(() => ({}))) as {
        message?: string;
      };
      throw new ConflictException(
        payload.message || "Tài khoản quản lý không hợp lệ để gán chi nhánh",
      );
    }
    if (response.status === 401 || response.status === 403) {
      throw new ForbiddenException("Không có quyền gán chi nhánh cho đối tác");
    }
    if (!response.ok) {
      throw new ServiceUnavailableException(
        "Identity không phản hồi khi gán quyền chi nhánh",
      );
    }
  }

  async verifyPassword(
    authorization: string | undefined,
    currentPassword: string,
    requestId?: string,
  ): Promise<void> {
    if (!authorization) {
      throw new UnauthorizedException("Thiếu token xác thực");
    }
    const baseUrl = this.identityBaseUrl();
    let response: Response;
    try {
      response = await fetch(`${baseUrl}/api/auth/verify-password`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: authorization,
          ...(requestId ? { "X-Request-Id": requestId } : {}),
        },
        body: JSON.stringify({ currentPassword }),
        signal: AbortSignal.timeout(5000),
      });
    } catch {
      this.telemetry.logger.warn("identity.verify_password.unavailable");
      throw new ServiceUnavailableException(
        "Không thể xác minh mật khẩu với Identity",
      );
    }
    if (response.status === 401) {
      throw new UnauthorizedException("Mật khẩu xác nhận không đúng");
    }
    if (response.status === 400) {
      throw new BadRequestException("Mật khẩu xác nhận không hợp lệ");
    }
    if (!response.ok) {
      throw new ServiceUnavailableException(
        "Identity không phản hồi khi xác minh mật khẩu",
      );
    }
  }
}
