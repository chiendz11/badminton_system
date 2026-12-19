import type { Actor } from "@badminton/auth-contracts";
import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { memoryStorage } from "multer";
import { AuthGuard } from "../common/auth/auth.guard";
import { CurrentActor } from "../common/auth/current-actor.decorator";
import {
  BulkFilesRequestDto,
  PresignUploadBodyDto,
  UploadFileBodyDto,
} from "./files.dto";
import { FilesService, type UploadedMulterFile } from "./files.service";

@Controller("files")
@UseGuards(AuthGuard)
export class FilesController {
  constructor(@Inject(FilesService) private readonly files: FilesService) {}

  @Post("presign")
  @HttpCode(201)
  presignUpload(
    @CurrentActor() actor: Actor,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: PresignUploadBodyDto,
  ) {
    return this.files.presignUpload(actor, idempotencyKey, body);
  }

  @Post(":fileId/complete")
  @HttpCode(200)
  completeUpload(
    @CurrentActor() actor: Actor,
    @Param("fileId") fileId: string,
  ) {
    return this.files.completeUpload(actor, fileId);
  }

  @Post()
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor("file", {
      storage: memoryStorage(),
      limits: { fileSize: 12 * 1024 * 1024 },
    }),
  )
  upload(
    @CurrentActor() actor: Actor,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Body() body: UploadFileBodyDto,
    @UploadedFile() file: UploadedMulterFile | undefined,
  ) {
    return this.files.upload(actor, idempotencyKey, body, file);
  }

  @Post("bulk-urls")
  @HttpCode(200)
  bulkUrls(@CurrentActor() actor: Actor, @Body() body: BulkFilesRequestDto) {
    return this.files.bulkUrls(actor, body.fileIds);
  }

  @Get(":fileId")
  getById(@CurrentActor() actor: Actor, @Param("fileId") fileId: string) {
    return this.files.getById(actor, fileId);
  }

  @Delete(":fileId")
  @HttpCode(204)
  async remove(@CurrentActor() actor: Actor, @Param("fileId") fileId: string) {
    await this.files.remove(actor, fileId);
  }
}
