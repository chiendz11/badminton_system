import { Module } from "@nestjs/common";
import { AuthModule } from "./common/auth/auth.module";
import { ObservabilityModule } from "./common/observability/observability.module";
import { DatabaseModule } from "./infrastructure/database/database.module";
import { AdsModule } from "./modules/ads/ads.module";
import { AvailabilityModule } from "./modules/availability/availability.module";
import { BookingsModule } from "./modules/bookings/bookings.module";
import { CentersModule } from "./modules/centers/centers.module";
import { CourtBlocksModule } from "./modules/court-blocks/court-blocks.module";
import { CourtsModule } from "./modules/courts/courts.module";
import { DisputesModule } from "./modules/disputes/disputes.module";
import { HealthModule } from "./modules/health/health.module";
import { InternalModule } from "./modules/internal/internal.module";
import { PassPostsModule } from "./modules/pass-posts/pass-posts.module";
import { PaymentsModule } from "./modules/payments/payments.module";
import { PartnersModule } from "./modules/partners/partners.module";
import { PricingModule } from "./modules/pricing/pricing.module";
import { ReservationsModule } from "./modules/reservations/reservations.module";
import { ReviewsModule } from "./modules/reviews/reviews.module";
import { SocialSessionsModule } from "./modules/social-sessions/social-sessions.module";
import { SubscriptionsModule } from "./modules/subscriptions/subscriptions.module";
@Module({
  imports: [
    ObservabilityModule,
    DatabaseModule,
    AuthModule,
    InternalModule,
    CentersModule,
    CourtBlocksModule,
    CourtsModule,
    PricingModule,
    AvailabilityModule,
    BookingsModule,
    ReservationsModule,
    PassPostsModule,
    PaymentsModule,
    PartnersModule,
    SubscriptionsModule,
    AdsModule,
    ReviewsModule,
    DisputesModule,
    SocialSessionsModule,
    HealthModule,
  ],
  providers: [],
  controllers: [],
  exports: [],
})
export class AppModule {}
