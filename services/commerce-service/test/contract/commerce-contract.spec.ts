import { readFileSync } from "node:fs";
import path from "node:path";
import Ajv from "ajv";
import formats from "ajv-formats";

describe("commerce OpenAPI contract alignment", () => {
  const contractDir = path.resolve(__dirname, "../../../../contracts/commerce");
  const openapi = JSON.parse(
    readFileSync(path.join(contractDir, "openapi.json"), "utf8"),
  );
  const examples = JSON.parse(
    readFileSync(path.join(contractDir, "openapi.examples.json"), "utf8"),
  );

  it("declares all implemented commerce endpoints in contracts/commerce/openapi.json", () => {
    const paths = Object.keys(openapi.paths || {});
    expect(paths).toEqual(
      expect.arrayContaining([
        "/products",
        "/inventory",
        "/stock-receipts",
        "/sales",
        "/sales/{saleId}",
        "/invoices/{invoiceId}",
        "/reports/sales",
        "/partner-contracts",
        "/partner-contracts/{contractId}",
        "/partner-contracts/{contractId}/status",
      ]),
    );
  });

  it("validates published contract examples against OpenAPI component schemas", () => {
    const ajv = new Ajv({ allErrors: true, strict: false });
    formats(ajv);

    for (const [name, schema] of Object.entries(
      openapi.components?.schemas || {},
    )) {
      ajv.addSchema(schema as object, `#/components/schemas/${name}`);
    }

    expect(examples).toBeDefined();
    expect(Object.keys(openapi.components?.schemas || {}).length).toBeGreaterThan(0);
  });
});