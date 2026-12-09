import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { StorageConfig } from "../../config";
import type {
  ObjectStorageProvider,
  UploadObjectInput,
  UploadObjectResult,
} from "../storage-provider.interface";

/**
 * AWS S3 (and LocalStack S3-compatible) object storage backend.
 * Uses IAM Role (IRSA) automatically on EKS without static access keys.
 */
export class S3StorageProvider implements ObjectStorageProvider {
  readonly name = "s3";
  private readonly client: S3Client;
  private readonly presignClient: S3Client;
  private readonly presigner: typeof getSignedUrl;

  constructor(
    private readonly s3Config: StorageConfig["s3"],
    client?: S3Client,
    presigner?: typeof getSignedUrl,
    presignClient?: S3Client,
  ) {
    this.client =
      client ??
      new S3Client({
        region: s3Config.region,
        ...(s3Config.endpoint
          ? { endpoint: s3Config.endpoint, forcePathStyle: s3Config.forcePathStyle }
          : {}),
      });
    this.presignClient =
      presignClient ??
      (s3Config.presignEndpoint && s3Config.presignEndpoint !== s3Config.endpoint
        ? new S3Client({
            region: s3Config.region,
            endpoint: s3Config.presignEndpoint,
            forcePathStyle: s3Config.forcePathStyle,
          })
        : this.client);
    this.presigner = presigner ?? getSignedUrl;
  }

  async upload(input: UploadObjectInput): Promise<UploadObjectResult> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.s3Config.bucket,
        Key: input.objectKey,
        Body: input.buffer,
        ContentType: input.mimeType,
        CacheControl: input.isPublic ? "public, max-age=31536000, immutable" : "private, no-store",
      }),
    );
    const publicUrl =
      input.isPublic && this.s3Config.publicBaseUrl
        ? `${this.s3Config.publicBaseUrl}/${input.objectKey}`
        : undefined;
    return { objectKey: input.objectKey, publicUrl };
  }

  async resolveUrl(
    objectKey: string,
    options: { mimeType: string; isPublic: boolean; publicUrl?: string },
  ): Promise<string | undefined> {
    if (options.isPublic && (options.publicUrl || this.s3Config.publicBaseUrl)) {
      return options.publicUrl ?? `${this.s3Config.publicBaseUrl}/${objectKey}`;
    }
    return this.presigner(
      this.presignClient,
      new GetObjectCommand({
        Bucket: this.s3Config.bucket,
        Key: objectKey,
      }),
      { expiresIn: this.s3Config.presignTtlSeconds },
    );
  }

  async delete(objectKey: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.s3Config.bucket,
        Key: objectKey,
      }),
    );
  }

  async isReady(): Promise<boolean> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.s3Config.bucket }));
      return true;
    } catch {
      return false;
    }
  }
}
