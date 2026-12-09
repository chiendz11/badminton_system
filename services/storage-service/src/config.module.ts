import { Global, Module } from "@nestjs/common";
import { loadStorageConfig, STORAGE_CONFIG } from "./config";

@Global()
@Module({
  providers: [
    {
      provide: STORAGE_CONFIG,
      useFactory: () => loadStorageConfig(),
    },
  ],
  exports: [STORAGE_CONFIG],
})
export class StorageConfigModule {}
