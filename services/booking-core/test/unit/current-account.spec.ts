import {
  type ExecutionContext,
  ForbiddenException,
  UnauthorizedException,
  ServiceUnavailableException,
  BadRequestException,
} from "@nestjs/common";
import { keys, signUser } from "../../../../packages/auth-contracts/test/keys";
import { CurrentAccountGuard } from "../../src/modules/internal/current-account.guard";
import { IdentityClientService } from "../../src/modules/internal/identity-client.service";
import { Telemetry } from "../../src/common/observability/telemetry";
import { assertCenterManager } from "../../src/common/auth/center-access";

const userId = "ba0d0000-0000-4000-8000-000000000011";
const active = {
  userId,
  role: "center_manager" as const,
  isActive: true,
  isVerified: true,
  authVersion: 0,
};
function context(path = "/api/v1/centers?managed=true") {
  const token = signUser({ role: "center_manager", authVersion: 0 }, {
    subject: userId,
    issuer: "badminton-identity",
    audience: "badminton-system",
    expiresIn: 900,
  });
  return {
    switchToHttp: () => ({
      getRequest: () => ({
        path,
        headers: { authorization: "Bearer " + token },
      }),
    }),
  } as ExecutionContext;
}
beforeEach(() => {
  process.env.IDENTITY_TEST_JWKS = JSON.stringify(keys.jwks);
});

test("case-insensitive API routing cannot skip current account authorization", async () => {
  const guard = new CurrentAccountGuard({
    account: async () => ({ ...active, isActive: false }),
  } as unknown as IdentityClientService);
  await expect(guard.canActivate(context("/API/v1/centers"))).rejects.toThrow(
    UnauthorizedException,
  );
});

test("restoring a manager role does not revive an old center assignment", () => {
  const actor = {
    userId,
    role: "center_manager" as const,
    name: "Manager",
    authVersion: 2,
  };
  const center = { managerId: userId, managerAuthVersion: 0 };
  expect(() => assertCenterManager(actor, center)).toThrow();
  expect(() =>
    assertCenterManager({ ...actor, role: "super_admin" }, center),
  ).not.toThrow();
  expect(() =>
    assertCenterManager(actor, { ...center, managerAuthVersion: 2 }),
  ).not.toThrow();
});

test.each([
  { isActive: false },
  { isVerified: false },
  { role: "user" },
  { authVersion: 1 },
])("Core immediately denies stale account state %o", async (patch) => {
  const identity = {
    account: jest.fn(async () => ({ ...active, ...patch })),
  } as unknown as IdentityClientService;
  const guard = new CurrentAccountGuard(identity);
  await expect(guard.canActivate(context())).rejects.toThrow(
    UnauthorizedException,
  );
});
test("Core uses the live directory for authenticated API reads and keeps operational credentials separate", async () => {
  const account = jest.fn(async () => active);
  const guard = new CurrentAccountGuard({
    account,
  } as unknown as IdentityClientService);
  await expect(guard.canActivate(context())).resolves.toBe(true);
  await expect(
    guard.canActivate(context("/internal/booking/centers/test/ownership")),
  ).resolves.toBe(true);
  expect(account).toHaveBeenCalledTimes(1);
  account.mockRejectedValueOnce(new ServiceUnavailableException());
  await expect(guard.canActivate(context())).rejects.toThrow(
    ServiceUnavailableException,
  );
});
test.each([
  { role: "super_admin" },
  { role: "user" },
  { isActive: false },
  { isVerified: false },
])("manager assignment rejects %o", async (patch) => {
  const service = new IdentityClientService(new Telemetry());
  jest
    .spyOn(service, "account")
    .mockResolvedValue({ ...active, ...patch } as typeof active);
  await expect(service.assertManageableUser(userId)).rejects.toThrow(
    BadRequestException,
  );
});

test("Core rejects accounts with mustChangePassword=true", async () => {
  const guard = new CurrentAccountGuard({
    account: async () => ({ ...active, mustChangePassword: true }),
  } as unknown as IdentityClientService);
  await expect(guard.canActivate(context())).rejects.toThrow(
    ForbiddenException,
  );
});
