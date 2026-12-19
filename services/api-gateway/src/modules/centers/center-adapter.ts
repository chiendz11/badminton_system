import type { Request } from "express";
import { BookingCoreClient } from "../../clients/booking-core.client";
import { GatewayError } from "../../middleware/http-errors";
import { centerView, id, pricingBands } from "../booking/legacy-mappers";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIRECT_URL_RE = /^(https?:\/\/|\/)/i;

export interface CenterStorageResolverConfig {
  url: string;
  timeoutMs?: number;
  transport?: typeof fetch;
}

export interface CenterIdentityResolverConfig {
  url?: string;
  timeoutMs?: number;
  transport?: typeof fetch;
}

export class CenterAdapter {
  constructor(
    private readonly core: BookingCoreClient,
    private readonly storage?: CenterStorageResolverConfig,
    private readonly identity?: CenterIdentityResolverConfig,
  ) {}
  async centers(req: Request) {
    const items: any[] = [];
    let page = 1;
    let total;
    do {
      const result = await this.core.call(
        req,
        `/api/v1/centers?limit=100&page=${page}${req.actor && req.actor.role !== "user" ? "&managed=true" : ""}`,
      );
      items.push(...result.items);
      total = result.total;
      page++;
    } while (items.length < total);
    const views = await this.hydrateImages(items.map(centerView));
    return this.hydrateManagers(req, views);
  }
  async center(req: Request, value: string) {
    const views = await this.hydrateImages([
      centerView(await this.core.call(req, "/api/v1/centers/" + id(value))),
    ]);
    const [view] = await this.hydrateManagers(req, views);
    return view;
  }
  requireManager(req: Request) {
    if (!req.actor) throw new GatewayError(401, "Cần bearer token");
    if (req.actor.role !== "center_manager" && req.actor.role !== "super_admin")
      throw new GatewayError(403, "Cần quyền quản lý");
  }
  async create(req: Request, data: any) {
    this.requireManager(req);
    const fields = this.fields(data, true);
    if (!fields.managerId) fields.managerId = req.actor!.userId;
    const views = await this.hydrateImages([
      centerView(await this.core.call(req, "/api/v1/centers", "POST", fields)),
    ]);
    const [view] = await this.hydrateManagers(req, views);
    return view;
  }
  async update(req: Request, centerId: string, data: any) {
    this.requireManager(req);
    const views = await this.hydrateImages([
      centerView(
        await this.core.call(
          req,
          "/api/v1/centers/" + id(centerId),
          "PATCH",
          this.fields(data, false),
        ),
      ),
    ]);
    const [view] = await this.hydrateManagers(req, views);
    return view;
  }
  async remove(req: Request, centerId: string) {
    this.requireManager(req);
    await this.core.call(req, "/api/v1/centers/" + id(centerId), "PATCH", {
      isActive: false,
    });
    return true;
  }
  /** Hydrates manager summary for super_admin queries using caller's bearer token (fail-open). */
  private async hydrateManagers(req: Request, views: any[]) {
    for (const view of views) view.manager = null;
    if (!views.length) return views;
    if (req.actor?.role !== "super_admin") return views;
    const authHeader = req.get?.("authorization") ?? req.headers?.authorization;
    const authorization = Array.isArray(authHeader) ? authHeader[0] : authHeader;
    if (!authorization || !this.identity?.url) return views;
    const hasManagerIds = views.some(
      (view) => typeof view.centerManagerId === "string" && view.centerManagerId.trim(),
    );
    if (!hasManagerIds) return views;

    const transport = this.identity.transport ?? fetch;
    const base = this.identity.url.replace(/\/+$/, "");
    const managerById = new Map<
      string,
      { userId: string; name: string; email: string | null; isActive: boolean }
    >();
    try {
      let offset = 0;
      let total = Infinity;
      const limit = 100;
      while (offset < total) {
        const response = await transport(
          `${base}/api/v1/users?role=center_manager&limit=${limit}&offset=${offset}`,
          {
            method: "GET",
            headers: {
              Authorization: authorization,
              Accept: "application/json",
              "Cache-Control": "no-store",
            },
            signal: AbortSignal.timeout(this.identity.timeoutMs ?? 5000),
            redirect: "error",
          },
        );
        if (!response.ok) break;
        const payload: any = await response.json();
        const users: any[] = Array.isArray(payload?.users) ? payload.users : [];
        if (users.length === 0) break;
        for (const user of users) {
          if (!user?.userId) continue;
          const userId = String(user.userId);
          managerById.set(userId.toLowerCase(), {
            userId,
            name: String(user.name || user.email || userId),
            email: typeof user.email === "string" ? user.email : null,
            isActive: Boolean(user.isActive),
          });
        }
        offset += users.length;
        total = typeof payload?.total === "number" ? payload.total : offset;
      }
    } catch {
      // Fail open: /graphql centers must still load even if identity-service is temporarily down.
      return views;
    }

    for (const view of views) {
      if (typeof view.centerManagerId !== "string") continue;
      const manager = managerById.get(view.centerManagerId.trim().toLowerCase());
      view.manager = manager ?? null;
    }
    return views;
  }
  /** Hydrates logoUrl and imageUrlList from direct paths/URLs and public storage UUIDs (fail-open). */
  private async hydrateImages(views: any[]) {
    if (!views.length) return views;
    const uuidSet = new Set<string>();
    const collectId = (raw: unknown) => {
      if (typeof raw !== "string") return;
      const trimmed = raw.trim();
      if (UUID_RE.test(trimmed)) uuidSet.add(trimmed.toLowerCase());
    };
    for (const view of views) {
      collectId(view.logoFileId);
      if (Array.isArray(view.imageFileIds)) {
        for (const fileId of view.imageFileIds) collectId(fileId);
      }
    }

    const resolvedByUuid = new Map<string, string>();
    if (uuidSet.size > 0 && this.storage?.url) {
      const transport = this.storage.transport ?? fetch;
      const base = this.storage.url.replace(/\/+$/, "");
      const allIds = Array.from(uuidSet);
      for (let i = 0; i < allIds.length; i += 100) {
        const batch = allIds.slice(i, i + 100);
        try {
          const response = await transport(`${base}/api/v1/files/public-urls`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fileIds: batch }),
            signal: AbortSignal.timeout(this.storage.timeoutMs ?? 5000),
            redirect: "error",
          });
          if (!response.ok) continue;
          const payload: any = await response.json();
          for (const item of payload?.items ?? []) {
            if (item?.id && typeof item?.url === "string" && item.url) {
              resolvedByUuid.set(String(item.id).toLowerCase(), item.url);
            }
          }
        } catch {
          // Fail open: /graphql centers must still load even if storage-service is temporarily down.
        }
      }
    }

    const resolveRef = (raw: unknown): string | null => {
      if (typeof raw !== "string") return null;
      const trimmed = raw.trim();
      if (!trimmed) return null;
      if (DIRECT_URL_RE.test(trimmed)) return trimmed;
      if (UUID_RE.test(trimmed)) return resolvedByUuid.get(trimmed.toLowerCase()) ?? null;
      return null;
    };

    for (const view of views) {
      view.logoUrl = resolveRef(view.logoFileId);
      view.imageUrlList = Array.isArray(view.imageFileIds)
        ? view.imageFileIds.map(resolveRef).filter((u: string | null): u is string => Boolean(u))
        : [];
    }
    return views;
  }
  private fields(data: any, create: boolean) {
    const fields: any = {};
    for (const key of [
      "name",
      "address",
      "phone",
      "description",
      "facilities",
      "googleMapUrl",
      "latitude",
      "longitude",
      "totalCourts",
      "slotGranularity",
      "isActive",
      "logoFileId",
      "imageFileIds",
    ])
      if (data[key] !== undefined && data[key] !== null)
        fields[key] = data[key];
    if (data.centerManagerId) fields.managerId = data.centerManagerId;
    if (data.pricing) {
      const bands = pricingBands(data.pricing);
      if (!create || bands.length) fields.pricingBands = bands;
    }
    if (!fields.googleMapUrl) delete fields.googleMapUrl;
    if (!create && data.googleMapUrl !== undefined && !data.googleMapUrl)
      fields.googleMapUrl = null;
    if (!create && data.latitude === null) fields.latitude = null;
    if (!create && data.longitude === null) fields.longitude = null;
    if (!create && data.logoFileId === null) fields.logoFileId = null;
    return fields;
  }
}
