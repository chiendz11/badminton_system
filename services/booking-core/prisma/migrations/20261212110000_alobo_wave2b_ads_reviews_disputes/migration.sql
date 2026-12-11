-- Wave 2B: PR/AdCampaigns, Verified Post-Check-In CenterReviews, and Disputes.
CREATE TYPE "AdCampaignPlacement" AS ENUM ('HOME_BANNER', 'TOURNAMENT_SPOTLIGHT', 'CENTER_FEATURED');
CREATE TYPE "AdCampaignPaymentStatus" AS ENUM ('PENDING', 'PAID', 'CANCELLED');
CREATE TYPE "DisputeCategory" AS ENUM ('QR_NOT_APPROVED', 'DOUBLE_BOOKING', 'PASS_SCAM', 'COURT_QUALITY', 'OTHER');
CREATE TYPE "DisputeStatus" AS ENUM ('OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED');
CREATE TYPE "DisputeActionTaken" AS ENUM ('NONE', 'WARN_CENTER', 'SUSPEND_CENTER', 'WARN_USER');

CREATE TABLE "AdCampaign" (
    "id" UUID NOT NULL,
    "partnerName" TEXT NOT NULL,
    "partnerContact" TEXT NOT NULL DEFAULT '',
    "centerId" UUID,
    "contentNewsId" TEXT,
    "title" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "imageUrl" TEXT,
    "targetUrl" TEXT,
    "placement" "AdCampaignPlacement" NOT NULL DEFAULT 'HOME_BANNER',
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "feeAmount" INTEGER NOT NULL DEFAULT 0,
    "paymentStatus" "AdCampaignPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "paidAt" TIMESTAMPTZ(3),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AdCampaign_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CenterReview" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "centerId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "rating" INTEGER NOT NULL,
    "comment" TEXT NOT NULL DEFAULT '',
    "managerReply" TEXT,
    "repliedBy" TEXT,
    "repliedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CenterReview_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "Dispute" (
    "id" UUID NOT NULL,
    "reporterUserId" TEXT NOT NULL,
    "reporterName" TEXT NOT NULL,
    "centerId" UUID,
    "bookingId" UUID,
    "category" "DisputeCategory" NOT NULL,
    "description" TEXT NOT NULL,
    "evidenceFileIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "DisputeStatus" NOT NULL DEFAULT 'OPEN',
    "actionTaken" "DisputeActionTaken" NOT NULL DEFAULT 'NONE',
    "resolutionNote" TEXT,
    "resolvedBy" TEXT,
    "resolvedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Dispute_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AdCampaign_isActive_paymentStatus_startsAt_endsAt_idx" ON "AdCampaign"("isActive", "paymentStatus", "startsAt", "endsAt");
CREATE INDEX "AdCampaign_paymentStatus_paidAt_idx" ON "AdCampaign"("paymentStatus", "paidAt");
CREATE UNIQUE INDEX "CenterReview_bookingId_key" ON "CenterReview"("bookingId");
CREATE INDEX "CenterReview_centerId_createdAt_idx" ON "CenterReview"("centerId", "createdAt");
CREATE INDEX "CenterReview_userId_createdAt_idx" ON "CenterReview"("userId", "createdAt");
CREATE INDEX "Dispute_status_createdAt_idx" ON "Dispute"("status", "createdAt");
CREATE INDEX "Dispute_reporterUserId_createdAt_idx" ON "Dispute"("reporterUserId", "createdAt");
CREATE INDEX "Dispute_centerId_status_idx" ON "Dispute"("centerId", "status");

ALTER TABLE "AdCampaign" ADD CONSTRAINT "AdCampaign_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CenterReview" ADD CONSTRAINT "CenterReview_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CenterReview" ADD CONSTRAINT "CenterReview_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;
