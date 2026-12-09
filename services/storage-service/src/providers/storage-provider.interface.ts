export const STORAGE_PROVIDER_TOKEN = Symbol("STORAGE_PROVIDER_TOKEN");

export interface UploadObjectInput {
  objectKey: string;
  buffer: Buffer;
  mimeType: string;
  resourceType: "image" | "raw";
  isPublic: boolean;
}

export interface UploadObjectResult {
  objectKey: string;
  publicUrl?: string;
}

export interface ObjectStorageProvider {
  readonly name: string;
  upload(input: UploadObjectInput): Promise<UploadObjectResult>;
  resolveUrl(objectKey: string, options: { mimeType: string; isPublic: boolean; publicUrl?: string }): Promise<string | undefined>;
  delete(objectKey: string, options: { mimeType: string; isPublic: boolean }): Promise<void>;
  isReady(): Promise<boolean>;
}
