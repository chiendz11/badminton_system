import { createHash } from "node:crypto";
import type { StorageConfig } from "../../config";
import type {
  ObjectStorageProvider,
  UploadObjectInput,
  UploadObjectResult,
} from "../storage-provider.interface";

/**
 * Signed REST client for Cloudinary. Only used when STORAGE_PROVIDER=cloudinary.
 */
export class CloudinaryStorageProvider implements ObjectStorageProvider {
  readonly name = "cloudinary";

  constructor(
    private readonly cloudinary: StorageConfig["cloudinary"],
    private readonly transport: typeof fetch = fetch,
  ) {}

  private sign(params: Record<string, string>): string {
    const query = Object.keys(params)
      .sort()
      .map((key) => `${key}=${params[key]}`)
      .join("&");
    return createHash("sha1")
      .update(`${query}${this.cloudinary.apiSecret}`)
      .digest("hex");
  }

  async upload(input: UploadObjectInput): Promise<UploadObjectResult> {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const accessType = input.isPublic ? "upload" : "authenticated";
    const signature = this.sign({
      public_id: input.objectKey,
      timestamp,
      type: accessType,
    });

    const form = new FormData();
    form.set("file", new Blob([new Uint8Array(input.buffer)], { type: input.mimeType }), "asset");
    form.set("public_id", input.objectKey);
    form.set("type", accessType);
    form.set("timestamp", timestamp);
    form.set("api_key", this.cloudinary.apiKey);
    form.set("signature", signature);

    const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
      this.cloudinary.cloudName,
    )}/${input.resourceType}/upload`;
    const response = await this.transport(endpoint, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(`Cloudinary upload failed with status ${response.status}`);
    }
    const payload = (await response.json()) as { secure_url?: string };
    return {
      objectKey: input.objectKey,
      publicUrl: input.isPublic ? payload.secure_url : undefined,
    };
  }

  async resolveUrl(
    objectKey: string,
    options: { mimeType: string; isPublic: boolean; publicUrl?: string },
  ): Promise<string | undefined> {
    if (options.isPublic && options.publicUrl) return options.publicUrl;
    const resourceType = options.mimeType === "application/pdf" ? "raw" : "image";
    const deliveryType = options.isPublic ? "upload" : "authenticated";
    return `https://res.cloudinary.com/${encodeURIComponent(
      this.cloudinary.cloudName,
    )}/${resourceType}/${deliveryType}/${objectKey}`;
  }

  async delete(
    objectKey: string,
    options: { mimeType: string; isPublic: boolean },
  ): Promise<void> {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const resourceType = options.mimeType === "application/pdf" ? "raw" : "image";
    const deliveryType = options.isPublic ? "upload" : "authenticated";
    const signature = this.sign({
      public_id: objectKey,
      timestamp,
      type: deliveryType,
    });
    const form = new URLSearchParams({
      public_id: objectKey,
      type: deliveryType,
      timestamp,
      api_key: this.cloudinary.apiKey,
      signature,
    });
    const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(
      this.cloudinary.cloudName,
    )}/${resourceType}/destroy`;
    const response = await this.transport(endpoint, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      throw new Error(`Cloudinary destroy failed with status ${response.status}`);
    }
  }

  async isReady(): Promise<boolean> {
    return Boolean(
      this.cloudinary.cloudName && this.cloudinary.apiKey && this.cloudinary.apiSecret,
    );
  }
}
