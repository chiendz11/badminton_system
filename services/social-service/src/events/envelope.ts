import { ROLES, type Role } from "@badminton/auth-contracts";
import { randomUUID } from "node:crypto";
import { SERVICE_NAME } from "../common/config/environment";

export const SOCIAL_EVENT_TYPES = {
  messageCreated: "social.message-created.v1",
  friendshipRequested: "social.friendship-requested.v1",
  friendshipAccepted: "social.friendship-accepted.v1",
} as const;

export const BOOKING_EVENT_TYPES = {
  passTransferred: "booking.pass-transferred.v1",
  passClosed: "booking.pass-closed.v1",
} as const;

export const IDENTITY_EVENT_TYPES = {
  userUpdated: "identity.user-updated.v1",
} as const;

/** contracts/events/domain-event.schema.json envelope. */
export interface DomainEventEnvelope<P = Record<string, unknown>> {
  id: string;
  type: string;
  aggregateId: string;
  createdAt: string;
  schemaVersion: 1;
  producer: string;
  correlationId: string;
  payload: P;
}

export function buildEnvelope<P>(input: {
  id?: string;
  type: string;
  aggregateId: string;
  correlationId: string;
  payload: P;
  createdAt?: Date;
}): DomainEventEnvelope<P> {
  return {
    id: input.id ?? randomUUID(),
    type: input.type,
    aggregateId: input.aggregateId,
    createdAt: (input.createdAt ?? new Date()).toISOString(),
    schemaVersion: 1,
    producer: SERVICE_NAME,
    correlationId: input.correlationId.slice(0, 128) || "social-service",
    payload: input.payload,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USER_ID = (value: unknown) => typeof value === "string" && value.length >= 1 && value.length <= 128;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export type BookingPassEvent =
  | { id: string; type: typeof BOOKING_EVENT_TYPES.passTransferred; postId: string; status: "SOLD" }
  | { id: string; type: typeof BOOKING_EVENT_TYPES.passClosed; postId: string; status: "CANCELLED" | "EXPIRED" };

function exactKeys(value: Record<string, unknown>, keys: string[]) {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => actual.includes(key));
}

/**
 * Strict parser for the two booking events social-service consumes. Anything else (wrong producer,
 * extra fields, wrong version) is rejected so a malformed message can never close or reopen a room.
 */
/** Common envelope checks of contracts/events/domain-event.schema.json for one producer. */
function envelopeOf(raw: unknown, producer: string): (Record<string, unknown> & { id: string }) | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const event = raw as Record<string, unknown>;
  if (
    !exactKeys(event, ["id", "type", "aggregateId", "createdAt", "schemaVersion", "producer", "correlationId", "payload"]) ||
    !isUuid(event.id) ||
    !isUuid(event.aggregateId) ||
    typeof event.createdAt !== "string" ||
    Number.isNaN(Date.parse(event.createdAt)) ||
    event.schemaVersion !== 1 ||
    event.producer !== producer ||
    typeof event.correlationId !== "string" ||
    event.correlationId.length < 1 ||
    event.correlationId.length > 128 ||
    !event.payload ||
    typeof event.payload !== "object" ||
    Array.isArray(event.payload)
  )
    return undefined;
  return event as Record<string, unknown> & { id: string };
}

/** Routing key of a raw message, used only to pick a handler; each handler re-validates fully. */
export function eventTypeOf(raw: unknown): string | undefined {
  return raw && typeof raw === "object" && typeof (raw as { type?: unknown }).type === "string"
    ? (raw as { type: string }).type
    : undefined;
}

export interface IdentityUserUpdatedEvent {
  id: string;
  type: typeof IDENTITY_EVENT_TYPES.userUpdated;
  userId: string;
  isActive: boolean;
  role: Role;
  version: number;
}

/** Strict parser for identity.user-updated.v1 (payload {userId,isActive,role,version}, no name). */
export function parseIdentityUserUpdated(raw: unknown): IdentityUserUpdatedEvent | undefined {
  const event = envelopeOf(raw, "identity-service");
  if (!event || event.type !== IDENTITY_EVENT_TYPES.userUpdated) return undefined;
  const payload = event.payload as Record<string, unknown>;
  if (
    !exactKeys(payload, ["userId", "isActive", "role", "version"]) ||
    !USER_ID(payload.userId) ||
    typeof payload.isActive !== "boolean" ||
    !ROLES.includes(payload.role as Role) ||
    !Number.isSafeInteger(payload.version) ||
    (payload.version as number) < 1
  )
    return undefined;
  return {
    id: event.id,
    type: IDENTITY_EVENT_TYPES.userUpdated,
    userId: payload.userId as string,
    isActive: payload.isActive,
    role: payload.role as Role,
    version: payload.version as number,
  };
}

export function parseBookingPassEvent(raw: unknown): BookingPassEvent | undefined {
  const event = envelopeOf(raw, "booking-core");
  if (!event) return undefined;
  const payload = event.payload as Record<string, unknown>;
  if (event.type === BOOKING_EVENT_TYPES.passTransferred) {
    if (
      !exactKeys(payload, ["transferId", "postId", "bookingId", "fromUserId", "toUserId"]) ||
      !isUuid(payload.transferId) ||
      !isUuid(payload.postId) ||
      !isUuid(payload.bookingId) ||
      !USER_ID(payload.fromUserId) ||
      !USER_ID(payload.toUserId)
    )
      return undefined;
    return { id: event.id, type: BOOKING_EVENT_TYPES.passTransferred, postId: payload.postId, status: "SOLD" };
  }
  if (event.type === BOOKING_EVENT_TYPES.passClosed) {
    if (
      !exactKeys(payload, ["postId", "status"]) ||
      !isUuid(payload.postId) ||
      (payload.status !== "CANCELLED" && payload.status !== "EXPIRED")
    )
      return undefined;
    return { id: event.id, type: BOOKING_EVENT_TYPES.passClosed, postId: payload.postId, status: payload.status };
  }
  return undefined;
}
