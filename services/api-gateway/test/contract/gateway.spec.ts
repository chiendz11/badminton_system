import {
  jwksUrl,
  signUser,
} from "../../../../packages/auth-contracts/test/keys";
import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import { createApp } from "../helpers/test-app";
import { buildSchema, parse, validate } from "graphql";
import { readFileSync } from "node:fs";
import path from "node:path";
import { centerTypeDefs } from "../../src/modules/centers/center.schema";
import { bookingView } from "../../src/modules/booking/legacy-mappers";
describe("published legacy UI contracts", () => {
  it("accepts the actual web/admin GraphQL fragments, queries and mutations", () => {
    const schema = buildSchema(centerTypeDefs);
    for (const app of ["web", "admin"]) {
      const file = path.resolve(
        process.cwd(),
        `../../apps/${app}/src/features/centers/api/center_service/${app === "web" ? "grahql" : "graphql"}/center.api.js`,
      );
      const text = readFileSync(file, "utf8"),
        constants: Record<string, string> = {};
      for (const match of text.matchAll(/const ([A-Z_]+) = `([\s\S]*?)`;/g)) {
        constants[match[1]] = match[2].replace(
          /\$\{([A-Z_]+)\}/g,
          (_all, key) => constants[key],
        );
      }
      for (const [key, query] of Object.entries(constants))
        if (key.includes("QUERY") || key.includes("MUTATION"))
          expect(validate(schema, parse(query)), key).toEqual([]);
    }
  });
  it("returns the admin invoice and customer history fields using server prices", () => {
    const result = bookingView({
      id: "booking-id",
      centerId: "center",
      centerName: "Trung tâm",
      userId: "customer",
      userName: "Khách",
      date: "2030-01-07",
      status: "CONFIRMED",
      type: "FIXED",
      totalPrice: 80000,
      selections: [
        { courtId: "court", courtName: "Sân 1", slots: [1020], price: 80000 },
      ],
      createdAt: "2030-01-01",
    });
    expect(result).toMatchObject({
      _id: "booking-id",
      bookingStatus: "confirmed",
      bookingType: "monthly",
      price: 80000,
      courtBookingDetails: [
        { courtId: "court", courtName: "Sân 1", timeslots: [17] },
      ],
    });
    expect(result.court_time).toContain("17:00–18:00");
  });
  it("passes the Core payment status through to the booking history", () => {
    const base = {
      id: "booking-id",
      centerId: "center",
      centerName: "Trung tâm",
      userId: "customer",
      userName: "Khách",
      date: "2030-01-07",
      status: "CONFIRMED",
      type: "DAILY",
      totalPrice: 80000,
      selections: [
        { courtId: "court", courtName: "Sân 1", slots: [1020], price: 80000 },
      ],
      createdAt: "2030-01-01",
    };
    expect(bookingView({ ...base, paymentStatus: "PAID" }).paymentStatus).toBe(
      "PAID",
    );
    expect(
      bookingView({ ...base, paymentStatus: "UNPAID" }).paymentStatus,
    ).toBe("UNPAID");
  });
  it("passes the owner-only passPost and pendingPayment through, absent stays absent", () => {
    const base = {
      id: "booking-id",
      centerId: "center",
      centerName: "Trung tâm",
      userId: "customer",
      userName: "Khách",
      date: "2030-01-07",
      status: "CONFIRMED",
      type: "DAILY",
      paymentStatus: "UNPAID",
      totalPrice: 80000,
      selections: [
        { courtId: "court", courtName: "Sân 1", slots: [1020], price: 80000 },
      ],
      createdAt: "2030-01-01",
    };
    const passPost = {
      id: "post-id",
      status: "ACTIVE",
      resalePrice: 70000,
      interestCount: 2,
    };
    const pendingPayment = {
      paymentAttemptId: "attempt-id",
      expiresAt: "2030-01-06T10:15:00.000Z",
      checkoutUrl: "https://pay.payos.vn/web/abc",
    };
    const owner = bookingView({ ...base, passPost, pendingPayment });
    expect(owner.passPost).toEqual(passPost);
    expect(owner.pendingPayment).toEqual(pendingPayment);
    const none = bookingView({ ...base, passPost: null, pendingPayment: null });
    expect(none.passPost).toBeNull();
    expect(none.pendingPayment).toBeNull();
    const manager = bookingView(base);
    expect("passPost" in manager).toBe(false);
    expect("pendingPayment" in manager).toBe(false);
  });
});

describe("gateway x-upstreams marked implemented are wired to the provider native path", () => {
  const contracts = path.resolve(process.cwd(), "../../contracts");
  const load = (file: string) =>
    JSON.parse(readFileSync(path.join(contracts, file), "utf8"));
  const gateway = load("gateway/openapi.json");
  const origins: Record<string, string> = {
    "booking-core": "http://core",
    "social-service": "http://social:3004",
    "notification-service": "http://notification:3006",
    "storage-service": "http://storage:3007",
    "commerce-service": "http://commerce:3003",
  };
  const id = "11111111-1111-4111-8111-111111111111";
  const entries = Object.entries(
    gateway["x-upstreams"] as Record<
      string,
      { service: string; path: string; status: string }
    >,
  ).filter(
    ([, upstream]) =>
      upstream.status === "implemented" && origins[upstream.service],
  );

  it("covers every Pass/Payment, Social, Notification, Storage and Commerce public path", () => {
    expect(entries.length).toBe(48);
  });

  it.each(entries)("%s", async (publicPath, upstream) => {
    const [file, pointer] = (gateway.paths[publicPath].$ref as string).split(
      "#",
    );
    const provider = load(path.join("gateway", file));
    expect(new URL(provider.servers[0].url).pathname).toBe("/api/v1");
    const item = pointer
      .split("/")
      .slice(1)
      .map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"))
      .reduce((node, key) => node[key], provider);
    const methods = ["get", "post", "put", "delete", "patch"].filter(
      (method) => item[method],
    );
    expect(methods.length).toBeGreaterThan(0);
    for (const method of methods) {
      expect(item[method]["x-gateway-path"]).toBe(publicPath);
      const transport = vi.fn<typeof fetch>(async () => Response.json({}));
      const app = createApp(
        {
          coreUrl: origins["booking-core"],
          socialUrl: origins["social-service"],
          notificationUrl: origins["notification-service"],
          storageUrl: origins["storage-service"],
          commerceUrl: origins["commerce-service"],
          identityJwksUrl: jwksUrl,
          issuer: "badminton-identity",
          audience: "badminton-system",
          origins: [],
          metricsToken: "monitor",
          timeout: 100,
        },
        transport,
      );
      const token = signUser(
        { authVersion: 0, sub: "customer", role: "user" },
        {
          issuer: "badminton-identity",
          audience: "badminton-system",
          expiresIn: "1h",
        },
      );
      const call = (request(app) as any)
        [method](publicPath.replace(/\{[^}]+\}/g, id))
        .set("Authorization", "Bearer " + token);
      if (method !== "get")
        call.set("Content-Type", "application/json").send("{}");
      await call.expect(200);
      expect(transport).toHaveBeenCalledTimes(1);
      expect(transport.mock.calls[0][0]).toBe(
        origins[upstream.service] +
          "/api/v1" +
          upstream.path.replace(/\{[^}]+\}/g, id),
      );
      expect((transport.mock.calls[0][1] as RequestInit).method).toBe(
        method.toUpperCase(),
      );
    }
  });
});
