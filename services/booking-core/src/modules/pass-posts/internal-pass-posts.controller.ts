import { M2M_SCOPES } from "@badminton/auth-contracts";
import {
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  UseGuards,
} from "@nestjs/common";
import {
  InternalTokenGuard,
  RequireServiceScope,
} from "../../common/auth/internal-token.guard";
import { PassPostsService } from "./pass-posts.service";

const uuid = new ParseUUIDPipe({ version: "4" });

/** Private M2M read used by Social to bind PASS_BOOKING conversations. */
@Controller("internal/booking")
@UseGuards(InternalTokenGuard)
export class InternalPassPostsController {
  constructor(
    @Inject(PassPostsService) private readonly service: PassPostsService,
  ) {}

  @Get("pass-posts/:postId")
  @RequireServiceScope(M2M_SCOPES.bookingPassPostsRead)
  passPost(@Param("postId", uuid) postId: string) {
    return this.service.internalView(postId);
  }
}
