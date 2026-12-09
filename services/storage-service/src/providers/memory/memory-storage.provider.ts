import type {
  ObjectStorageProvider,
  UploadObjectInput,
  UploadObjectResult,
} from "../storage-provider.interface";

/** Deterministic in-memory backend for local dev without S3/Cloudinary and automated tests. */
export class MemoryStorageProvider implements ObjectStorageProvider {
  readonly name = "memory";
  readonly objects = new Map<string, UploadObjectInput>();

  async upload(input: UploadObjectInput): Promise<UploadObjectResult> {
    this.objects.set(input.objectKey, input);
    return {
      objectKey: input.objectKey,
      publicUrl: `https://storage.badminton.local/objects/${input.objectKey}`,
    };
  }

  async resolveUrl(objectKey: string): Promise<string | undefined> {
    return `https://storage.badminton.local/objects/${objectKey}`;
  }

  async delete(objectKey: string): Promise<void> {
    this.objects.delete(objectKey);
  }

  async isReady(): Promise<boolean> {
    return true;
  }
}
