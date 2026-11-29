import {
  createM2mTokenClient,
  M2M_AUDIENCES,
  M2M_SCOPES,
} from "@badminton/auth-contracts";
import { describe, expect, it, vi } from "vitest";
import {
  fixtureCredentials,
  tokenFixtureResponse,
} from "../../../../packages/auth-contracts/test/keys";

describe("M2M token client", () => {
  it("coalesces concurrent calls, caches the token and refreshes 30 seconds before expiry", async () => {
    let now = 0;
    const transport = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => tokenFixtureResponse());
    const token = createM2mTokenClient(
      fixtureCredentials,
      M2M_AUDIENCES.identity,
      M2M_SCOPES.identityUsersRead,
      transport,
      () => now,
    );

    await expect(Promise.all([token(), token(), token()])).resolves.toEqual(
      Array(3).fill("fixture-service-jwt"),
    );
    expect(transport).toHaveBeenCalledTimes(1);
    const [url, options] = transport.mock.calls[0];
    expect(url).toBe(fixtureCredentials.tokenUrl);
    expect(options).toMatchObject({ method: "POST", redirect: "error" });
    expect((options?.body as URLSearchParams).get("audience")).toBe(
      M2M_AUDIENCES.identity,
    );
    expect((options?.body as URLSearchParams).get("scope")).toBe(
      M2M_SCOPES.identityUsersRead,
    );

    now = 269_999;
    await token();
    expect(transport).toHaveBeenCalledTimes(1);

    now = 270_000;
    await Promise.all([token(), token()]);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("clears a failed exchange so the next request can recover", async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockImplementationOnce(async () => tokenFixtureResponse());
    const token = createM2mTokenClient(
      fixtureCredentials,
      M2M_AUDIENCES.identity,
      M2M_SCOPES.identityUsersRead,
      transport,
    );
    await expect(token()).rejects.toThrow(
      "Identity did not issue a service token",
    );
    await expect(token()).resolves.toBe("fixture-service-jwt");
  });
});
