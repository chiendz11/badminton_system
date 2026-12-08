import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { AuthRequest } from "../../common/auth/auth.types";
import {
  CreatePassPostDto,
  InterestListDto,
  PassPostListDto,
  TransferPassPostDto,
  UpdatePassPostDto,
} from "./dto/pass-post.dto";
import { PassPostsService } from "./pass-posts.service";

const uuid = new ParseUUIDPipe({ version: "4" });

/**
 * Public reads rely on the global CurrentAccountGuard, which verifies a bearer
 * token when present and leaves `req.actor` undefined for anonymous callers.
 */
@Controller("api/v1/pass-posts")
export class PassPostsController {
  constructor(
    @Inject(PassPostsService) private readonly service: PassPostsService,
  ) {}

  @Get() list(@Req() req: AuthRequest, @Query() query: PassPostListDto) {
    return this.service.list(query, req.actor);
  }

  @Post()
  @UseGuards(AuthGuard)
  create(
    @Req() req: AuthRequest,
    @Body() data: CreatePassPostDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.create(req.actor, data, key);
  }

  @Get(":postId") get(
    @Req() req: AuthRequest,
    @Param("postId", uuid) postId: string,
  ) {
    return this.service.get(postId, req.actor);
  }

  @Patch(":postId")
  @UseGuards(AuthGuard)
  update(
    @Req() req: AuthRequest,
    @Param("postId", uuid) postId: string,
    @Body() data: UpdatePassPostDto,
  ) {
    return this.service.update(req.actor, postId, data);
  }

  @Delete(":postId")
  @UseGuards(AuthGuard)
  @HttpCode(204)
  async cancel(@Req() req: AuthRequest, @Param("postId", uuid) postId: string) {
    await this.service.cancel(req.actor, postId);
  }

  @Put(":postId/interest")
  @UseGuards(AuthGuard)
  @HttpCode(204)
  async addInterest(
    @Req() req: AuthRequest,
    @Param("postId", uuid) postId: string,
  ) {
    await this.service.addInterest(req.actor, postId);
  }

  @Delete(":postId/interest")
  @UseGuards(AuthGuard)
  @HttpCode(204)
  async removeInterest(
    @Req() req: AuthRequest,
    @Param("postId", uuid) postId: string,
  ) {
    await this.service.removeInterest(req.actor, postId);
  }

  @Get(":postId/interests")
  @UseGuards(AuthGuard)
  interests(
    @Req() req: AuthRequest,
    @Param("postId", uuid) postId: string,
    @Query() query: InterestListDto,
  ) {
    return this.service.interests(req.actor, postId, query);
  }

  @Post(":postId/transfer")
  @UseGuards(AuthGuard)
  @HttpCode(200)
  transfer(
    @Req() req: AuthRequest,
    @Param("postId", uuid) postId: string,
    @Body() data: TransferPassPostDto,
    @Headers("idempotency-key") key?: string,
  ) {
    return this.service.transfer(req.actor, postId, data, key);
  }
}
