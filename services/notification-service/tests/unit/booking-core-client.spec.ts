import { describe, expect, it, vi } from "vitest";
import { BookingCoreCenterDirectory } from "../../src/adapters/booking-core.client";
import { DependencyUnavailableError } from "../../src/adapters/directories";

const credentials = {
  tokenUrl: "http://identity:8084/oauth/token",
  clientId: "notification-service",
  clientSecret: "local-notification-m2m-secret-change-me-0006",
};
const center = "a1104000-0000-4000-8000-000000000020";

function transport(handler: (url: URL) => Response) {
  return vi.fn(async (input: string | URL | Request, _init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/oauth/token")
      return Response.json({
        access_token: "service-token",
        token_type: "Bearer",
        expires_in: 300,
        scope: "booking:centers:ownership:read booking:centers:customers:read",
      });
    return handler(url);
  });
}

describe("Booking Core center directory", () => {
  it("asks ownership with the manager id and M2M token", async () => {
    const fetchMock = transport((url) => {
      expect(url.pathname).toBe(`/internal/booking/centers/${center}/ownership`);
      expect(url.searchParams.get("managerId")).toBe("manager-1");
      return Response.json({ centerId: center, name: "A", managerId: "manager-1", isActive: true, isManager: true });
    });
    const client = new BookingCoreCenterDirectory("http://booking-core:3000", credentials, fetchMock as any);
    await expect(client.ownership(center, "manager-1")).resolves.toMatchObject({ isManager: true });
    const call = fetchMock.mock.calls.find(([u]) => String(u).includes("/internal/"));
    expect(call?.[1]?.headers).toMatchObject({ Authorization: "Bearer service-token" });
  });

  it("returns customers for a date and maps 404 to null", async () => {
    const ok = new BookingCoreCenterDirectory(
      "http://booking-core:3000",
      credentials,
      transport(() => Response.json({ centerId: center, date: "2026-12-07", userIds: ["u1", "u2"] })) as any,
    );
    await expect(ok.customersOn(center, "2026-12-07")).resolves.toEqual(["u1", "u2"]);
    const missing = new BookingCoreCenterDirectory(
      "http://booking-core:3000",
      credentials,
      transport(() => new Response("{}", { status: 404 })) as any,
    );
    await expect(missing.customersOn(center, "2026-12-07")).resolves.toBeNull();
  });

  it("treats 5xx and network failures as temporary unavailability", async () => {
    const down = new BookingCoreCenterDirectory(
      "http://booking-core:3000",
      credentials,
      transport(() => new Response("", { status: 503 })) as any,
    );
    await expect(down.ownership(center)).rejects.toBeInstanceOf(DependencyUnavailableError);
  });
});
