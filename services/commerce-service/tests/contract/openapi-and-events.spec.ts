import { readFileSync } from "node:fs";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";

const root = path.resolve(process.cwd(), "../..");
const openapi = JSON.parse(
  readFileSync(path.join(root, "contracts/commerce/openapi.json"), "utf8"),
);
const examples = JSON.parse(
  readFileSync(path.join(root, "contracts/commerce/openapi.examples.json"), "utf8"),
);
const domainEvents = JSON.parse(
  readFileSync(path.join(root, "contracts/events/domain-event.schema.json"), "utf8"),
);

describe("Commerce OpenAPI & Event Contracts", () => {
  it("đánh dấu mọi endpoint commerce là implemented và có x-gateway-path khớp gateway", () => {
    const gateway = JSON.parse(
      readFileSync(path.join(root, "contracts/gateway/openapi.json"), "utf8"),
    );
    expect(openapi["x-implementation-status"]).toBe("implemented");
    for (const [p, methods] of Object.entries<Record<string, any>>(openapi.paths)) {
      for (const [method, op] of Object.entries(methods)) {
        expect(op["x-implementation-status"], `${method} ${p}`).toBe("implemented");
        if (!p.startsWith("/health/")) {
          const gwPath = op["x-gateway-path"];
          expect(gwPath, `${method} ${p}`).toBe(`/api/commerce${p}`);
          expect(gateway["x-upstreams"][gwPath]?.status).toBe("implemented");
        }
      }
    }
  });

  it("kiểm tra tất cả valid/invalid examples của commerce OpenAPI bằng Ajv 2020", () => {
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    addFormats(ajv);
    ajv.addSchema({
      $id: "commerce.openapi.json",
      components: openapi.components,
    });

    for (const item of examples.valid) {
      const validate = ajv.compile({
        $ref: `commerce.openapi.json#/components/schemas/${item.schema}`,
      });
      const ok = validate(item.value);
      expect(ok, `${item.schema}: ${ajv.errorsText(validate.errors)}`).toBe(true);
    }

    for (const item of examples.invalid) {
      const validate = ajv.compile({
        $ref: `commerce.openapi.json#/components/schemas/${item.schema}`,
      });
      expect(validate(item.value), `${item.schema} should fail`).toBe(false);
    }
  });

  it("đối chiếu payload commerce.sale-created.v1 & commerce.low-stock-alert.v1 với domain-event.schema.json", () => {
    const ajv = new Ajv2020({ strict: false, allErrors: true });
    addFormats(ajv);
    const validateEvent = ajv.compile(domainEvents);

    const saleCreated = {
      id: "11111111-1111-4111-8111-111111111111",
      type: "commerce.sale-created.v1",
      aggregateId: "22222222-2222-4222-8222-222222222222",
      createdAt: new Date().toISOString(),
      schemaVersion: 1,
      producer: "commerce-service",
      correlationId: "req-sale-1",
      payload: {
        saleId: "22222222-2222-4222-8222-222222222222",
        centerId: "33333333-3333-4333-8333-333333333333",
        totalAmount: 120000,
        currency: "VND",
      },
    };
    expect(validateEvent(saleCreated), ajv.errorsText(validateEvent.errors)).toBe(true);

    const lowStock = {
      id: "44444444-4444-4444-8444-444444444444",
      type: "commerce.low-stock-alert.v1",
      aggregateId: "55555555-5555-4555-8555-555555555555",
      createdAt: new Date().toISOString(),
      schemaVersion: 1,
      producer: "commerce-service",
      correlationId: "req-sale-1",
      payload: {
        productId: "55555555-5555-4555-8555-555555555555",
        centerId: "33333333-3333-4333-8333-333333333333",
        managerId: "staff-1",
        currentStock: 3,
        threshold: 5,
      },
    };
    expect(validateEvent(lowStock), ajv.errorsText(validateEvent.errors)).toBe(true);
  });
});
