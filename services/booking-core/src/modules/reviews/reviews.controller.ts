import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from "@nestjs/common";
import { AuthGuard } from "../../common/auth/auth.guard";
import { AuthRequest } from "../../common/auth/auth.types";
import { CreateReviewDto, ReplyReviewDto } from "./dto/review.dto";
import { ReviewsService } from "./reviews.service";

const uuid = new ParseUUIDPipe({ version: "4" });

@Controller("api/v1")
export class ReviewsController {
  constructor(
    @Inject(ReviewsService) private readonly service: ReviewsService,
  ) {}

  @Get("centers/:centerId/reviews")
  listCenterReviews(@Param("centerId", uuid) centerId: string) {
    return this.service.listCenterReviews(centerId);
  }

  @Post("bookings/:bookingId/review")
  @UseGuards(AuthGuard)
  createReview(
    @Req() req: AuthRequest,
    @Param("bookingId", uuid) bookingId: string,
    @Body() data: CreateReviewDto,
  ) {
    return this.service.createReview(req.actor, bookingId, data);
  }

  @Post("reviews/:reviewId/reply")
  @UseGuards(AuthGuard)
  replyReview(
    @Req() req: AuthRequest,
    @Param("reviewId", uuid) reviewId: string,
    @Body() data: ReplyReviewDto,
  ) {
    return this.service.replyReview(req.actor, reviewId, data);
  }
}
