import { readFileSync } from "node:fs";
import path from "node:path";
import { METHOD_METADATA, PATH_METADATA } from "@nestjs/common/constants";
import { RequestMethod } from "@nestjs/common";
import Ajv2020 from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { describe, expect, it } from "vitest";
import vendored from "../../src/events/domain-event.schema.json";
import { EVENT_TYPES, isValidDomainEvent } from "../../src/events/domain-event";
import { HealthController } from "../../src/health/health.controller";
import { mapEvent } from "../../src/notification/notification-mapper";
import { NotificationsController } from "../../src/notification/notifications.controller";
import { toView } from "../../src/notification/notifications.service";
import { NotificationRepository } from "../../src/notification/notification.repository";
import {
  NOTIFICATION_CREATED,
  NOTIFICATION_DELETED,
  NOTIFICATION_READ_STATE,
} from "../../src/realtime/notification-realtime";
import { DELETE_BATCH } from "../../src/notification/notifications.service";
import { SOCKET_NAMESPACE, SOCKET_PATH } from "../../src/realtime/notification.gateway";
import { expectSchema, openapi, repoRoot } from "../support/openapi";
import { samples } from "../support/events";

const read = (file: string) => JSON.parse(readFileSync(path.join(repoRoot, file), "utf8"));

describe("event input contract", () => {
  it("vendored schema is identical to contracts/events/domain-event.schema.json", () => {
    expect(vendored).toEqual(read("contracts/events/domain-event.schema.json"));
  });

  it("accepts the contract's positive examples and rejects its negative examples", () => {
    const examples = read("contracts/events/domain-event.schema.examples.json");
    for (const sample of examples.valid) expect(isValidDomainEvent(sample)).toBe(true);
    for (const sample of examples.invalid) expect(isValidDomainEvent(sample)).toBe(false);
  });

  it("test fixtures cover all 24 types and each one is schema-valid", () => {
    expect(Object.keys(samples).sort()).toEqual([...EVENT_TYPES].sort());
    const ajv = new Ajv2020({ strict: false });
    addFormats(ajv);
    const validate = ajv.compile(read("contracts/events/domain-event.schema.json"));
    for (const make of Object.values(samples)) {
      const value = make();
      expect(validate(value), `${value.type}: ${ajv.errorsText(validate.errors)}`).toBe(true);
    }
  });
});

describe("REST output contract", () => {
  const repository = new NotificationRepository({} as any, {} as any, {} as any, {} as any);
  const context = {
    superAdminUserIds: ["admin-1"],
    passPostSellerUserId: "user-seller",
    audienceUserIds: ["user-1"],
    urgentRecipientUserIds: ["user-1"],
  };

  it("every mapped notification renders as a contract Notification", () => {
    for (const make of Object.values(samples)) {
      const event = make();
      const docs = repository.buildDocuments(event, mapEvent(event, context), new Date());
      for (const doc of docs) expectSchema("Notification", toView(doc));
    }
  });

  it("read notifications keep readAt as date-time and pages match NotificationPage", () => {
    const event = samples["booking.pass-transferred.v1"]();
    const [doc] = repository.buildDocuments(event, mapEvent(event), new Date());
    const view = toView({ ...doc, isRead: true, readAt: new Date() });
    expectSchema("NotificationPage", { items: [view], nextCursor: null });
    expectSchema("NotificationPage", { items: [], nextCursor: "abc" });
  });

  it("only URGENT drafts get an EMAIL channel copy", () => {
    const urgent = samples["booking.payment-reconciliation.v1"]();
    const docs = repository.buildDocuments(urgent, mapEvent(urgent, context), new Date());
    expect(docs.map((d) => d.channel)).toEqual(["IN_APP", "EMAIL", "IN_APP", "EMAIL"]);
    const normal = samples["booking.pass-created.v1"]();
    expect(repository.buildDocuments(normal, mapEvent(normal), new Date()).map((d) => d.channel)).toEqual(["IN_APP"]);
  });

  it("DELETE /notifications answers DeleteNotificationsResponse and requires read=true", () => {
    expectSchema("DeleteNotificationsResponse", { deletedCount: 0 });
    const op = openapi.paths["/notifications"].delete;
    const read = op.parameters.find((p: { name?: string }) => p.name === "read");
    expect(read).toMatchObject({ in: "query", required: true, schema: { const: true } });
    expect(openapi.paths["/notifications/{notificationId}"].delete.responses).toHaveProperty("204");
  });

  it("every contract operation is served by a controller route", () => {
    const routes = new Set<string>();
    for (const controller of [NotificationsController, HealthController]) {
      const base = (Reflect.getMetadata(PATH_METADATA, controller) as string) ?? "";
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = (controller.prototype as unknown as Record<string, object>)[name];
        const sub = Reflect.getMetadata(PATH_METADATA, handler);
        if (sub === undefined || name === "constructor") continue;
        const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler) as number].toLowerCase();
        const full = "/" + [base, sub].filter((s) => s && s !== "/").join("/").replace(/:(\w+)/g, "{$1}");
        routes.add(`${method} ${full}`);
      }
    }
    for (const [route, operations] of Object.entries(openapi.paths as Record<string, object>))
      for (const method of Object.keys(operations)) expect(routes).toContain(`${method} ${route}`);
  });
});

describe("socket output contract (contracts/sockets/notification-event.schema.json)", () => {
  const schema = read("contracts/sockets/notification-event.schema.json");
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  const validate = ajv.compile(schema);
  const expectEvent = (event: string, payload: unknown) => {
    const envelope = { direction: "server_to_client", event, payload };
    expect(validate(envelope), `${event}: ${ajv.errorsText(validate.errors)}`).toBe(true);
  };
  const repository = new NotificationRepository({} as any, {} as any, {} as any, {} as any);

  it("embeds exactly the REST Notification schema", () => {
    expect(schema.$defs.Notification).toEqual(openapi.components.schemas.Notification);
  });

  it("documents the namespace and path the gateway serves", () => {
    expect(schema.description).toContain(`Namespace ${SOCKET_NAMESPACE} on path ${SOCKET_PATH}`);
  });

  it("accepts the positive examples and rejects the negative ones", () => {
    const examples = read("contracts/sockets/notification-event.schema.examples.json");
    for (const sample of examples.valid) expect(validate(sample), ajv.errorsText(validate.errors)).toBe(true);
    for (const sample of examples.invalid) expect(validate(sample)).toBe(false);
  });

  it("every pushed notification.created payload matches the schema", () => {
    const context = {
      superAdminUserIds: ["admin-1"],
      passPostSellerUserId: "user-seller",
      audienceUserIds: ["user-1"],
      urgentRecipientUserIds: ["user-1"],
    };
    for (const make of Object.values(samples)) {
      const event = make();
      const docs = repository.buildDocuments(event, mapEvent(event, context), new Date());
      for (const doc of docs.filter((d) => d.channel === "IN_APP"))
        expectEvent(NOTIFICATION_CREATED, { notification: toView(doc), unreadCount: 1, urgentUnreadCount: 0 });
    }
    expectEvent(NOTIFICATION_READ_STATE, { unreadCount: 0, urgentUnreadCount: 0 });
    // What PUT /{id}/read and PUT /read-all add, so other tabs update the right rows.
    expectEvent(NOTIFICATION_READ_STATE, {
      unreadCount: 1,
      urgentUnreadCount: 0,
      notificationIds: ["a1104000-0000-4000-8000-0000000000a1"],
    });
    expectEvent(NOTIFICATION_READ_STATE, { unreadCount: 0, urgentUnreadCount: 0, all: true });
    expectEvent("error", { code: "TOKEN_EXPIRED", requestId: "r-1" });
  });

  it("notification.deleted carries at most one delete page of ids", () => {
    const ids = Array.from({ length: DELETE_BATCH }, (_, i) => `a1104000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    expectEvent(NOTIFICATION_DELETED, { ids });
    expect(schema.oneOf.find((b: any) => b.properties.event.const === NOTIFICATION_DELETED).properties.payload.properties.ids.maxItems).toBe(DELETE_BATCH);
  });

  it("declares no client-to-server event: the namespace is push only", () => {
    const directions = schema.oneOf.map((branch: any) => branch.properties.direction.const);
    expect(new Set(directions)).toEqual(new Set(["server_to_client"]));
  });
});
