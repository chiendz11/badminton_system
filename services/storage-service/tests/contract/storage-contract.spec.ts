import { readFileSync } from "node:fs";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";

const root = path.resolve(process.cwd(), "../..");
const contract = JSON.parse(
  readFileSync(path.join(root, "contracts/storage/openapi.json"), "utf8"),
);
const errorSchema = JSON.parse(
  readFileSync(path.join(root, "contracts/shared/error.schema.json"), "utf8"),
);

const BASE_URL = "https://badminton.local/contracts";
const ajv = new Ajv2020({ allErrors: false, strict: false });
addFormats(ajv);
ajv.addSchema(errorSchema, `${BASE_URL}/shared/error.schema.json`);
ajv.addSchema(contract, `${BASE_URL}/storage/openapi.json`);

const validateMetadata = ajv.getSchema(`${BASE_URL}/storage/openapi.json#/components/schemas/FileMetadata`)!;
const validatePage = ajv.getSchema(`${BASE_URL}/storage/openapi.json#/components/schemas/FileMetadataPage`)!;
const validateHealth = ajv.getSchema(`${BASE_URL}/storage/openapi.json#/components/schemas/Health`)!;
const validateError = ajv.getSchema(`${BASE_URL}/storage/openapi.json#/components/schemas/Error`)!;

describe("contracts/storage/openapi.json alignment", () => {
  it("marks all storage endpoints implemented", () => {
    for (const [p, ops] of Object.entries<Record<string, any>>(contract.paths)) {
      for (const method of Object.keys(ops)) {
        expect(ops[method]["x-implementation-status"], `${method} ${p}`).toBe("implemented");
        expect(ops[method]["x-delivery-status"], `${method} ${p}`).toBe("implemented");
      }
    }
  });

  it("validates FileMetadata, FileMetadataPage, Health, and Error shapes", () => {
    const sample = {
      id: "11111111-1111-4111-8111-111111111111",
      uploaderUserId: "user-1",
      type: "AVATAR",
      mimeType: "image/png",
      sizeBytes: 128,
      status: "READY",
      url: "https://cdn.example.com/avatar.png",
    };
    expect(validateMetadata(sample)).toBe(true);
    expect(validateMetadata({ ...sample, extra: true })).toBe(false);
    expect(validatePage({ items: [sample], nextCursor: null })).toBe(true);
    expect(validateHealth({ status: "live" })).toBe(true);
    expect(validateHealth({ status: "ready" })).toBe(true);
    expect(
      validateError({
        code: "FORBIDDEN",
        message: "Không có quyền",
        requestId: "req-1",
      }),
    ).toBe(true);
  });
});
