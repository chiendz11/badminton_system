import { readFileSync } from "node:fs";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";

export const repoRoot = path.resolve(__dirname, "../../../..");
export const openapi = JSON.parse(readFileSync(path.join(repoRoot, "contracts/notification/openapi.json"), "utf8"));
const errorSchema = JSON.parse(readFileSync(path.join(repoRoot, "contracts/shared/error.schema.json"), "utf8"));

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const components = structuredClone(openapi.components);
const { $schema: _ignored, ...errorBody } = errorSchema;
components.schemas.Error = errorBody;
ajv.addSchema({ $id: "notification-openapi", components });

/** Validates a value against `#/components/schemas/<name>` of the notification contract. */
export function expectSchema(name: string, value: unknown) {
  const validate = ajv.getSchema(`notification-openapi#/components/schemas/${name}`);
  if (!validate) throw new Error(`Unknown schema ${name}`);
  if (!validate(value))
    throw new Error(`${name} violated: ${ajv.errorsText(validate.errors)}\n${JSON.stringify(value, null, 2)}`);
}
