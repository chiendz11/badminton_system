import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { StorageConfig } from "../../config";
import type {
  InspectedObject,
  ObjectStorageProvider,
  PresignedUploadInput,
  PresignedUploadResult,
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
        requestChecksumCalculation: "WHEN_REQUIRED",
        responseChecksumValidation: "WHEN_REQUIRED",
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
            requestChecksumCalculation: "WHEN_REQUIRED",
            responseChecksumValidation: "WHEN_REQUIRED",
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

  async createPresignedUpload(
    input: PresignedUploadInput,
  ): Promise<PresignedUploadResult> {
    const cacheControl = input.isPublic
      ? "public, max-age=31536000, immutable"
      : "private, no-store";
    const uploadUrl = await this.presigner(
      this.presignClient,
      new PutObjectCommand({
        Bucket: this.s3Config.bucket,
        Key: input.objectKey,
        ContentType: input.mimeType,
        CacheControl: cacheControl,
      }),
      { expiresIn: this.s3Config.presignTtlSeconds },
    );
    return {
      uploadUrl,
      headers: {
        "Content-Type": input.mimeType,
        "Cache-Control": cacheControl,
      },
      expiresInSeconds: this.s3Config.presignTtlSeconds,
    };
  }

  async inspectObject(objectKey: string): Promise<InspectedObject> {
    let contentLength: number | undefined;
    try {
      const head = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.s3Config.bucket,
          Key: objectKey,
        }),
      );
      contentLength = head.ContentLength;
    } catch (error) {
      const meta = error as {
        name?: string;
        $metadata?: { httpStatusCode?: number };
      };
      if (meta?.name === "NotFound" || meta?.$metadata?.httpStatusCode === 404) {
        return { exists: false };
      }
      throw error;
    }

    const rangeRes = await this.client.send(
      new GetObjectCommand({
        Bucket: this.s3Config.bucket,
        Key: objectKey,
        Range: "bytes=0-15",
      }),
    );
    let headBytes: Buffer | undefined;
    if (rangeRes.Body && typeof (rangeRes.Body as { transformToByteArray?: () => Promise<Uint8Array> }).transformToByteArray === "function") {
      headBytes = Buffer.from(
        await (rangeRes.Body as { transformToByteArray: () => Promise<Uint8Array> }).transformToByteArray(),
      );
    }
    return { exists: true, contentLength, headBytes };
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
