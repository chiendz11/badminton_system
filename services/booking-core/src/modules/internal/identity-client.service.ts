import {
  BadRequestException,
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
}
