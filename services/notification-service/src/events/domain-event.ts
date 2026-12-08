import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import schema from "./domain-event.schema.json";

/** All routing keys (= event `type`) declared in contracts/events/domain-event.schema.json. */
export const EVENT_TYPES: readonly string[] = (
  schema.oneOf as Array<{ properties: { type: { const: string } } }>
).map((variant) => variant.properties.type.const);

export interface DomainEvent<P = Record<string, unknown>> {
  id: string;
  type: string;
  aggregateId: string;
  createdAt: string;
  schemaVersion: 1;
  producer: string;
  correlationId: string;
  payload: P;
}

const ajv = new Ajv2020({ allErrors: false, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);

export class InvalidEventError extends Error {
  constructor(
    message: string,
    readonly eventId?: string,
    readonly eventType?: string,
  ) {
    super(message);
  }
}

/** Parses and validates a raw broker message against the shared envelope schema. */
export function parseDomainEvent(raw: Buffer | string): DomainEvent {
  let value: unknown;
  try {
    value = JSON.parse(typeof raw === "string" ? raw : raw.toString("utf8"));
  } catch {
    throw new InvalidEventError("Message body is not valid JSON");
  }
  const loose = (value ?? {}) as { id?: unknown; type?: unknown };
  const eventId = typeof loose.id === "string" ? loose.id.slice(0, 128) : undefined;
  const eventType = typeof loose.type === "string" ? loose.type.slice(0, 128) : undefined;
  if (!validate(value)) {
    const known = eventType && EVENT_TYPES.includes(eventType);
    throw new InvalidEventError(
      known
        ? "Event does not match domain-event.schema.json"
        : "Unknown or missing event type",
      eventId,
      eventType,
    );
  }
  return value as unknown as DomainEvent;
}

export function isValidDomainEvent(value: unknown): boolean {
  return validate(value) as boolean;
}
