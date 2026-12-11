import type { Actor } from "@badminton/auth-contracts";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma } from "../../../generated/client";
import { assertCenterManager } from "../../common/auth/center-access";
import { Clock, Telemetry } from "../../common/observability/telemetry";
import { PrismaService } from "../../infrastructure/database/prisma.service";
import { CreateReviewDto, ReplyReviewDto } from "./dto/review.dto";

@Injectable()
export class ReviewsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(Telemetry) private readonly telemetry: Telemetry,
  ) {}

  async listCenterReviews(centerId: string) {
    const center = await this.prisma.center.findUnique({
      where: { id: centerId },
      select: { id: true },
    });
    if (!center) {
      throw new NotFoundException("Không tìm thấy trung tâm");
    }

    const items = await this.prisma.centerReview.findMany({
      where: { centerId },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 100,
    });

    const totalReviews = items.length;
    const averageRating =
      totalReviews > 0
        ? Math.round(
            (items.reduce((sum, r) => sum + r.rating, 0) / totalReviews) * 10,
          ) / 10
        : 0;

    return {
      centerId,
      averageRating,
      totalReviews,
      items,
    };
  }

  async createReview(actor: Actor, bookingId: string, data: CreateReviewDto) {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: {
        reservation: { select: { centerId: true } },
        review: { select: { id: true } },
      },
    });
    if (!booking) {
      throw new NotFoundException("Không tìm thấy đơn đặt sân");
    }
    if (booking.ownerUserId !== actor.userId) {
      throw new ForbiddenException(
        "Chỉ người sở hữu đơn đặt sân được gửi đánh giá",
      );
    }
    if (booking.status !== "CHECKED_IN" && booking.status !== "COMPLETED") {
      throw new BadRequestException(
        "Chỉ có thể đánh giá sau khi đã check-in hoặc hoàn thành buổi chơi",
      );
    }
    if (booking.review) {
      throw new ConflictException("Bạn đã đánh giá đơn đặt sân này rồi");
    }

    try {
      const review = await this.prisma.centerReview.create({
        data: {
          bookingId,
          centerId: booking.reservation.centerId,
          userId: actor.userId,
          userName: actor.name || booking.ownerUserName,
          rating: data.rating,
          comment: data.comment?.trim() ?? "",
        },
      });
      this.telemetry.event("center_review_created", {
        reviewId: review.id,
        centerId: review.centerId,
        rating: review.rating,
      });
      return review;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictException("Bạn đã đánh giá đơn đặt sân này rồi");
      }
      throw error;
    }
  }

  async replyReview(actor: Actor, reviewId: string, data: ReplyReviewDto) {
    const review = await this.prisma.centerReview.findUnique({
      where: { id: reviewId },
      include: {
        center: {
          select: { id: true, managerId: true, managerAuthVersion: true },
        },
      },
    });
    if (!review) {
      throw new NotFoundException("Không tìm thấy đánh giá");
    }
    assertCenterManager(actor, review.center);

    return this.prisma.centerReview.update({
      where: { id: reviewId },
      data: {
        managerReply: data.managerReply.trim(),
        repliedBy: actor.userId,
        repliedAt: this.clock.now(),
      },
    });
  }
}
