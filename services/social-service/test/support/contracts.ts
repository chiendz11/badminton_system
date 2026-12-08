import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { readFileSync } from "node:fs";
import path from "node:path";

const CONTRACTS = path.resolve(__dirname, "../../../../contracts");
const read = (relative: string) => JSON.parse(readFileSync(path.join(CONTRACTS, relative), "utf8"));

export const socialOpenApi = read("social/openapi.json");
export const socketSchema = read("sockets/social-event.schema.json");
export const socketExamples = read("sockets/social-event.schema.examples.json");
export const domainEventSchema = read("events/domain-event.schema.json");
export const domainEventExamples = read("events/domain-event.schema.examples.json");
export const errorSchema = read("shared/error.schema.json");

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);
ajv.addSchema(errorSchema, "error.schema.json");

/** Component schemas of contracts/social/openapi.json, with the shared error $ref resolved. */
const components = JSON.parse(
  JSON.stringify(socialOpenApi.components.schemas).replace(/"\.\.\/shared\/error\.schema\.json"/g, '"error.schema.json"'),
);
ajv.addSchema({ $id: "social", components: { schemas: components } });

export function socialValidator(name: string) {
  const validate = ajv.getSchema(`social#/components/schemas/${name}`);
  if (!validate) throw new Error("Unknown social schema " + name);
  return validate;
}

export const validateSocketEvent = ajv.compile(socketSchema);
export const validateDomainEvent = ajv.compile(domainEventSchema);
export const validateError = ajv.getSchema("error.schema.json")!;

export function expectValid(validate: ReturnType<typeof ajv.compile>, value: unknown) {
  const ok = validate(value);
  if (!ok) throw new Error(JSON.stringify({ value, errors: validate.errors }, null, 2));
}

/** Socket server→client wrapper used by the socket contract. */
export const serverEvent = (event: string, payload: unknown) => ({ direction: "server_to_client", event, payload });
export const clientEvent = (event: string, payload: unknown) => ({ direction: "client_to_server", event, payload });
