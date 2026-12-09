import { createUserJwtVerifier } from "@badminton/auth-contracts";
import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { ACTOR_VERIFIER, AuthGuard } from "./common/auth/auth.guard";
import { Telemetry } from "./common/telemetry";
import { STORAGE_CONFIG, type StorageConfig } from "./config";
import { StorageConfigModule } from "./config.module";
import { FilesController } from "./files/files.controller";
import { FilesService } from "./files/files.service";
import { HealthController } from "./health/health.controller";
import { FILE_ASSET_MODEL, FileAssetSchema } from "./metadata/file-asset.schema";
import { CloudinaryStorageProvider } from "./providers/cloudinary/cloudinary-storage.provider";
import { MemoryStorageProvider } from "./providers/memory/memory-storage.provider";
import { S3StorageProvider } from "./providers/s3/s3-storage.provider";
import { STORAGE_PROVIDER_TOKEN } from "./providers/storage-provider.interface";

@Module({
  imports: [
    StorageConfigModule,
    MongooseModule.forRootAsync({
      inject: [STORAGE_CONFIG],
      useFactory: (config: StorageConfig) => ({
        uri: config.mongoUri,
        serverSelectionTimeoutMS: 5000,
      }),
    }),
    MongooseModule.forFeature([{ name: FILE_ASSET_MODEL, schema: FileAssetSchema }]),
  ],
  controllers: [FilesController, HealthController],
  providers: [
    Telemetry,
    {
      provide: ACTOR_VERIFIER,
      inject: [STORAGE_CONFIG],
      useFactory: (config: StorageConfig) =>
        createUserJwtVerifier({
          url: config.identityJwksUrl,
          issuer: config.jwtIssuer,
          audience: config.jwtAudience,
        }),
    },
    AuthGuard,
    FilesService,
    {
      provide: STORAGE_PROVIDER_TOKEN,
      inject: [STORAGE_CONFIG],
      useFactory: (config: StorageConfig) => {
        if (config.provider === "s3") return new S3StorageProvider(config.s3);
        if (config.provider === "cloudinary") {
          return new CloudinaryStorageProvider(config.cloudinary);
        }
        return new MemoryStorageProvider();
      },
    },
  ],
})
export class AppModule {}
