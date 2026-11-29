import {
  BadRequestException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  readIdentityAccount,
  IdentityLookupError,
  type IdentityAccount,
} from "@badminton/auth-contracts";
import { Telemetry } from "../../common/observability/telemetry";

@Injectable()
export class IdentityClientService {
  constructor(@Inject(Telemetry) private readonly telemetry: Telemetry) {}

  async account(userId: string): Promise<IdentityAccount> {
    try {
      return await readIdentityAccount(
        userId,
        process.env.IDENTITY_INTERNAL_URL,
        process.env.INTERNAL_SERVICE_TOKEN,
      );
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
