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

export class CenterAdapter {
  constructor(
    private readonly core: BookingCoreClient,
    private readonly storage?: CenterStorageResolverConfig,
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
    return this.hydrateImages(items.map(centerView));
  }
  async center(req: Request, value: string) {
    const [view] = await this.hydrateImages([
      centerView(await this.core.call(req, "/api/v1/centers/" + id(value))),
    ]);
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
    const [view] = await this.hydrateImages([
      centerView(await this.core.call(req, "/api/v1/centers", "POST", fields)),
    ]);
    return view;
  }
  async update(req: Request, centerId: string, data: any) {
    this.requireManager(req);
    const [view] = await this.hydrateImages([
      centerView(
        await this.core.call(
          req,
          "/api/v1/centers/" + id(centerId),
          "PATCH",
          this.fields(data, false),
        ),
      ),
    ]);
    return view;
  }
  async remove(req: Request, centerId: string) {
    this.requireManager(req);
    await this.core.call(req, "/api/v1/centers/" + id(centerId), "PATCH", {
      isActive: false,
    });
    return true;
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
          const response = await transport(`${base}/files/public-urls`, {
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
