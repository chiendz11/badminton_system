import { ExecutionContext } from "@nestjs/common";
import { beforeAll, describe, expect, it } from "vitest";
import { AuthGuard } from "../../src/common/auth/auth.guard";
import { verifyAccessToken } from "../../src/common/auth/verify-actor";
import { AppError } from "../../src/common/http/app-error";
import { foreignKey, installTestIdentity, userToken } from "../support/identity";

function context(headers: Record<string, string>) {
  const request: Record<string, unknown> = { headers };
  return {
    request,
    ctx: { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext,
  };
}

describe("HTTP auth guard", () => {
  beforeAll(() => installTestIdentity());

  it("derives the actor from verified claims", async () => {
    const { request, ctx } = context({ authorization: "Bearer " + userToken("user-a") });
    await expect(new AuthGuard().canActivate(ctx)).resolves.toBe(true);
    expect(request.actor).toMatchObject({ userId: "user-a", role: "user" });
    expect((request.actor as { expiresAt: number }).expiresAt).toBeGreaterThan(Date.now());
  });

  it.each([
    ["missing header", {}],
    ["non bearer", { authorization: "Basic abc" }],
    ["foreign signature", { authorization: "Bearer " + userToken("user-a", { signWith: foreignKey() }) }],
    ["wrong audience", { authorization: "Bearer " + userToken("user-a", { audience: "other" }) }],
    ["wrong issuer", { authorization: "Bearer " + userToken("user-a", { issuer: "other" }) }],
    ["expired", { authorization: "Bearer " + userToken("user-a", { expiresInSeconds: -10 }) }],
  ])("rejects %s with 401", async (_name, headers) => {
    const { ctx } = context(headers as Record<string, string>);
    const error = await new AuthGuard().canActivate(ctx).catch((e) => e);
    expect(error).toBeInstanceOf(AppError);
    expect(error.getStatus()).toBe(401);
  });

  it("verifyAccessToken exposes the expiry used to drop sockets", async () => {
    const actor = await verifyAccessToken(userToken("user-b", { expiresInSeconds: 60 }));
    expect(actor.expiresAt - Date.now()).toBeLessThanOrEqual(60_000);
  });
});
