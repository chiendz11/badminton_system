import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import http from "../../src/shared/api/http.js";
import {
  confirmBookingToDB,
  getPendingMapping,
  cancelBooking,
} from "../../src/features/booking/api/booking_service/rest/booking.js";
import { getCenterInfoByIdGQL } from "../../src/features/centers/api/center_service/grahql/center.api.js";
import { getBookingHistory } from "../../src/features/booking/api/booking_service/rest/user.api.js";
import * as pass from "../../src/features/pass/api/passPosts.js";
import * as payments from "../../src/features/payments/api/payments.js";
const requests: any[] = [];
beforeEach(() => {
  requests.length = 0;
  http.defaults.adapter = async (config: any) => {
    requests.push(config);
    return {
      status: 200,
      statusText: "OK",
      headers: {},
      config,
      data:
        config.url === "/graphql"
          ? { data: { center: { centerId: "center-1", courts: [] } } }
          : {
              booking: { _id: "booking-1" },
              mapping: { "court-1": ["trống"] },
              bookingHistory: [],
            },
    };
  };
});
afterEach(() => {
  delete (window as any).__BADMINTON_SESSION__;
  vi.unstubAllEnvs();
});
describe("upstream customer API contracts", () => {
  it("preserves the legacy hold endpoint and hourly payload", async () => {
    const payload = {
      centerId: "center-1",
      bookDate: "2030-01-07",
      userName: "Khách",
      courtBookingDetails: [{ courtId: "court-1", timeslots: [17, 18] }],
    };
    expect(await confirmBookingToDB(payload)).toEqual(
      expect.objectContaining({ booking: { _id: "booking-1" } }),
    );
    expect(requests[0].url).toBe("/api/booking/pending/pendingBookingToDB");
    expect(JSON.parse(requests[0].data)).toEqual(payload);
  });
  it("preserves the mapping and user-history endpoints and response envelopes", async () => {
    expect(await getPendingMapping("center-1", "2030-01-07")).toEqual({
      "court-1": ["trống"],
    });
    await getBookingHistory("user-1", { page: 2, limit: 10 });
    expect(requests.map((r) => r.url)).toEqual([
      "/api/booking/pending/mapping",
      "/api/user/user-1/booking-history",
    ]);
    expect(requests[1].params).toEqual({ page: 2, limit: 10 });
  });
  it("keeps GraphQL centre detail queries and their variables", async () => {
    expect(await getCenterInfoByIdGQL("center-1")).toEqual({
      centerId: "center-1",
      courts: [],
    });
    expect(requests[0].url).toBe("/graphql");
    expect(JSON.parse(requests[0].data).variables).toEqual({
      centerId: "center-1",
    });
  });
  it("sends only the host-supplied bearer token and client ID, with no refresh or login request", async () => {
    (window as any).__BADMINTON_SESSION__ = { accessToken: "external-token" };
    vi.stubEnv("VITE_CLIENT_ID", "web-client");
    await cancelBooking("booking-1");
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe("/api/booking/booking-1");
    expect(requests[0].headers.Authorization).toBe("Bearer external-token");
    expect(requests[0].headers["x-client-id"]).toBe("web-client");
  });
});

// ---------------------------------------------------------------------------
// M5 clients are checked against the provider OpenAPI documents themselves:
// the URL must match an operation's x-gateway-path, the body must satisfy the
// request schema (required keys, no extra keys under additionalProperties:false),
// query keys must be declared, and Idempotency-Key is sent where required.
// ---------------------------------------------------------------------------
type Doc = { paths: Record<string, any>; components: { schemas: Record<string, any>; parameters: Record<string, any> } };
function contractsDir() {
  for (let dir = resolve(process.cwd()); ; dir = dirname(dir)) {
    if (existsSync(join(dir, "contracts", "booking", "openapi.json"))) return join(dir, "contracts");
    if (dirname(dir) === dir) throw new Error("contracts/ not found above " + process.cwd());
  }
}
const load = (name: string): Doc =>
  JSON.parse(readFileSync(join(contractsDir(), name, "openapi.json"), "utf8"));
const docs = ["booking", "social", "notification"].map(load);

function deref(doc: Doc, node: any): any {
  if (node && node.$ref) {
    const [, , kind, name] = node.$ref.split("/");
    return (doc.components as any)[kind][name];
  }
  return node;
}

function findOperation(method: string, url: string) {
  for (const doc of docs)
    for (const item of Object.values(doc.paths))
      for (const [verb, op] of Object.entries<any>(item)) {
        const gateway = op?.["x-gateway-path"];
        if (!gateway || verb !== method) continue;
        const pattern = new RegExp(`^${gateway.replace(/\{[^}]+\}/g, "[^/]+")}$`);
        if (pattern.test(url)) return { doc, op, item };
      }
  return null;
}

function schemaAccepts(doc: Doc, schema: any, body: any): boolean {
  schema = deref(doc, schema);
  if (schema.oneOf) return schema.oneOf.filter((s: any) => schemaAccepts(doc, s, body)).length === 1;
  const props = schema.properties ?? {};
  if ((schema.required ?? []).some((key: string) => !(key in body))) return false;
  if (schema.additionalProperties === false && Object.keys(body).some((key) => !(key in props))) return false;
  return Object.entries<any>(props).every(([key, prop]) => {
    if (!(key in body)) return true;
    if (prop.const !== undefined) return body[key] === prop.const;
    if (prop.type === "integer") return Number.isInteger(body[key]);
    if (prop.type === "string") return typeof body[key] === "string";
    return true;
  });
}

function expectContract(config: any) {
  const url = config.url;
  const method = config.method;
  const found = findOperation(method, url);
  expect(found, `${method.toUpperCase()} ${url} is not a gateway operation`).not.toBeNull();
  const { doc, op, item } = found!;
  const params = [...(item.parameters ?? []), ...(op.parameters ?? [])].map((p: any) => deref(doc, p));
  const queryNames = params.filter((p: any) => p.in === "query").map((p: any) => p.name);
  for (const key of Object.keys(config.params ?? {})) expect(queryNames).toContain(key);
  if (params.some((p: any) => p.in === "header" && p.name === "Idempotency-Key" && p.required))
    expect(config.headers["Idempotency-Key"]).toMatch(/^[A-Za-z0-9_-]{8,128}$/);
  const bodySchema = op.requestBody?.content?.["application/json"]?.schema;
  if (bodySchema) expect(schemaAccepts(doc, bodySchema, JSON.parse(config.data))).toBe(true);
  else expect(config.data ?? null).toBeNull();
}

describe("M5 gateway clients (pass, payments)", () => {
  const POST = "11111111-1111-4111-8111-111111111111";
  const BOOKING = "55555555-5555-4555-8555-555555555555";

  it("pass market endpoints use x-gateway-path and contract payloads", async () => {
    await pass.listPassPosts({ mine: true, date: "2030-01-07", centerId: BOOKING, cursor: "c1" });
    await pass.getPassPost(POST);
    await pass.createPassPost({ bookingId: BOOKING, resalePrice: 150000, description: "Bận" });
    await pass.updatePassPost(POST, { resalePrice: 120000, description: "Giảm giá" });
    await pass.updatePassPost(POST, { description: "" });
    await pass.cancelPassPost(POST);
    await pass.addInterest(POST);
    await pass.removeInterest(POST);
    await pass.listInterests(POST, { cursor: "c2" });
    await pass.transferPassPost(POST, "buyer-9");
    await pass.getPassEligibility(BOOKING);
    expect(requests.map((r) => `${r.method.toUpperCase()} ${r.url}`)).toEqual([
      "GET /api/booking/pass-posts",
      `GET /api/booking/pass-posts/${POST}`,
      "POST /api/booking/pass-posts",
      `PATCH /api/booking/pass-posts/${POST}`,
      `PATCH /api/booking/pass-posts/${POST}`,
      `DELETE /api/booking/pass-posts/${POST}`,
      `PUT /api/booking/pass-posts/${POST}/interest`,
      `DELETE /api/booking/pass-posts/${POST}/interest`,
      `GET /api/booking/pass-posts/${POST}/interests`,
      `POST /api/booking/pass-posts/${POST}/transfer`,
      `GET /api/booking/bookings/${BOOKING}/pass-eligibility`,
    ]);
    expect(requests[0].params).toEqual({ mine: "true", date: "2030-01-07", centerId: BOOKING, cursor: "c1", limit: 12 });
    expect(JSON.parse(requests[2].data)).toEqual({ bookingId: BOOKING, resalePrice: 150000, description: "Bận" });
    expect(JSON.parse(requests[3].data)).toEqual({ resalePrice: 120000, description: "Giảm giá" });
    expect(JSON.parse(requests[4].data)).toEqual({ description: "" });
    expect(JSON.parse(requests[9].data)).toEqual({ receiverUserId: "buyer-9" });
    requests.forEach(expectContract);
  });

  it("payment endpoints send only bookingId and poll by attempt id", async () => {
    sessionStorage.clear();
    await payments.createCheckout(BOOKING);
    await payments.getPaymentStatus("88888888-8888-4888-8888-888888888888");
    expect(requests.map((r) => r.url)).toEqual([
      "/api/booking/payments/checkout",
      "/api/booking/payments/88888888-8888-4888-8888-888888888888",
    ]);
    expect(JSON.parse(requests[0].data)).toEqual({ bookingId: BOOKING });
    requests.forEach(expectContract);
  });

});

describe("owner booking fields and payment summary match the booking contract", () => {
  const booking = JSON.parse(readFileSync(join(contractsDir(), "booking", "booking-response.schema.json"), "utf8"));
  const payment = load("booking").components.schemas;

  it("HistoryTab reads passPost {id,status,resalePrice,interestCount} and pendingPayment {paymentAttemptId,expiresAt,checkoutUrl}", () => {
    expect(booking.properties.passPost.required.sort()).toEqual(["id", "interestCount", "resalePrice", "status"]);
    expect(booking.properties.passPost.properties.status.enum.sort()).toEqual(["ACTIVE", "CANCELLED", "EXPIRED", "SOLD"]);
    expect(booking.properties.pendingPayment.required.sort()).toEqual(["checkoutUrl", "expiresAt", "paymentAttemptId"]);
  });

  it("PaymentResult reads expiresAt and booking {id,centerName,date,courts[{name,slots}],amount}", () => {
    expect(payment.PaymentStatus.required).toContain("expiresAt");
    expect(payment.PaymentStatus.properties.booking.$ref).toBe("#/components/schemas/PaymentBookingSummary");
    const summary = payment.PaymentBookingSummary;
    expect(summary.required.sort()).toEqual(["amount", "centerName", "courts", "date", "id"]);
    expect(summary.properties.courts.items.required.sort()).toEqual(["name", "slots"]);
  });
});
