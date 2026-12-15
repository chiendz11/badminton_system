-- Wave 2A: Partner Onboarding & SaaS B2B Subscription models.
CREATE TYPE "PartnerApplicationStatus" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED');
CREATE TYPE "PartnerApplicationType" AS ENUM ('NEW_PARTNER', 'ADD_BRANCH');
CREATE TYPE "SubscriptionBillingCycle" AS ENUM ('TRIAL', 'MONTHLY', 'QUARTERLY', 'YEARLY');
CREATE TYPE "CenterSubscriptionStatus" AS ENUM ('TRIAL', 'PENDING_PAYMENT', 'ACTIVE', 'PAST_DUE', 'SUSPENDED');
CREATE TYPE "SubscriptionInvoiceStatus" AS ENUM ('PENDING', 'PAID', 'EXPIRED', 'FAILED');

CREATE TABLE "SubscriptionPlan" (
    "id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "billingCycle" "SubscriptionBillingCycle" NOT NULL,
    "priceVnd" INTEGER NOT NULL,
    "durationDays" INTEGER NOT NULL,
    "maxCourts" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SubscriptionPlan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CenterSubscription" (
    "id" UUID NOT NULL,
    "centerId" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "status" "CenterSubscriptionStatus" NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "graceEndsAt" TIMESTAMPTZ(3) NOT NULL,
    "autoHiddenAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CenterSubscription_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SubscriptionInvoice" (
    "id" UUID NOT NULL,
    "subscriptionId" UUID NOT NULL,
    "centerId" UUID NOT NULL,
    "planId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'VND',
    "status" "SubscriptionInvoiceStatus" NOT NULL DEFAULT 'PENDING',
    "providerOrderCode" BIGINT NOT NULL,
    "checkoutUrl" TEXT,
    "providerPaymentLinkId" TEXT,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "idempotencyKey" TEXT,
    "fingerprint" TEXT NOT NULL,
    "paidAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SubscriptionInvoice_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SubscriptionReminder" (
    "subscriptionId" UUID NOT NULL,
    "cycleEndsAt" TIMESTAMPTZ(3) NOT NULL,
    "daysRemaining" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SubscriptionReminder_pkey" PRIMARY KEY ("subscriptionId", "cycleEndsAt", "daysRemaining")
);

CREATE TABLE "PartnerApplication" (
    "id" UUID NOT NULL,
    "type" "PartnerApplicationType" NOT NULL DEFAULT 'NEW_PARTNER',
    "status" "PartnerApplicationStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "applicantUserId" TEXT,
    "applicantName" TEXT NOT NULL,
    "applicantEmail" TEXT NOT NULL,
    "applicantPhone" TEXT NOT NULL,
    "centerName" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "totalCourts" INTEGER NOT NULL,
    "documentFileIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "requestedPlanCode" TEXT,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdCenterId" UUID,
    "provisionedUserId" TEXT,
    "reviewedBy" TEXT,
    "reviewNote" TEXT,
    "reviewedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PartnerApplication_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SubscriptionPlan_code_key" ON "SubscriptionPlan"("code");
CREATE UNIQUE INDEX "CenterSubscription_centerId_key" ON "CenterSubscription"("centerId");
CREATE INDEX "CenterSubscription_status_endsAt_idx" ON "CenterSubscription"("status", "endsAt");
CREATE INDEX "CenterSubscription_status_graceEndsAt_idx" ON "CenterSubscription"("status", "graceEndsAt");
CREATE UNIQUE INDEX "SubscriptionInvoice_providerOrderCode_key" ON "SubscriptionInvoice"("providerOrderCode");
CREATE UNIQUE INDEX "SubscriptionInvoice_userId_idempotencyKey_key" ON "SubscriptionInvoice"("userId", "idempotencyKey");
CREATE INDEX "SubscriptionInvoice_centerId_status_idx" ON "SubscriptionInvoice"("centerId", "status");
CREATE INDEX "SubscriptionInvoice_status_expiresAt_idx" ON "SubscriptionInvoice"("status", "expiresAt");
CREATE INDEX "PartnerApplication_status_createdAt_idx" ON "PartnerApplication"("status", "createdAt");
CREATE INDEX "PartnerApplication_applicantUserId_createdAt_idx" ON "PartnerApplication"("applicantUserId", "createdAt");
CREATE INDEX "PartnerApplication_applicantEmail_idx" ON "PartnerApplication"("applicantEmail");

ALTER TABLE "CenterSubscription" ADD CONSTRAINT "CenterSubscription_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CenterSubscription" ADD CONSTRAINT "CenterSubscription_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SubscriptionInvoice" ADD CONSTRAINT "SubscriptionInvoice_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "CenterSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubscriptionInvoice" ADD CONSTRAINT "SubscriptionInvoice_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SubscriptionInvoice" ADD CONSTRAINT "SubscriptionInvoice_planId_fkey" FOREIGN KEY ("planId") REFERENCES "SubscriptionPlan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SubscriptionReminder" ADD CONSTRAINT "SubscriptionReminder_subscriptionId_fkey" FOREIGN KEY ("subscriptionId") REFERENCES "CenterSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
