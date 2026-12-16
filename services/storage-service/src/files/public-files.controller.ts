import { Body, Controller, HttpCode, Inject, Post } from "@nestjs/common";
import { BulkFilesRequestDto } from "./files.dto";
import { FilesService } from "./files.service";

/** Public read-only resolution endpoint for public media (e.g., center logos and court images). */
@Controller("files")
export class PublicFilesController {
  constructor(@Inject(FilesService) private readonly files: FilesService) {}

  @Post("public-urls")
  @HttpCode(200)
  publicUrls(@Body() body: BulkFilesRequestDto) {
    return this.files.publicUrls(body.fileIds);
  }
}
