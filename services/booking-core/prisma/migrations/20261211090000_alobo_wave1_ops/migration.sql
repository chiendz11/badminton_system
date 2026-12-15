-- Extend enums for Wave 1 Alobo counter ops, manual QR approval, court blocks & reconciliation.
ALTER TYPE "BookingStatus" ADD VALUE IF NOT EXISTS 'WAITING_APPROVAL';
ALTER TYPE "BookingStatus" ADD VALUE IF NOT EXISTS 'CHECKED_IN';
ALTER TYPE "BookingStatus" ADD VALUE IF NOT EXISTS 'COMPLETED';
ALTER TYPE "BookingStatus" ADD VALUE IF NOT EXISTS 'NO_SHOW';

ALTER TYPE "PaymentAttemptStatus" ADD VALUE IF NOT EXISTS 'WAITING_APPROVAL';
ALTER TYPE "PaymentAttemptStatus" ADD VALUE IF NOT EXISTS 'REJECTED';
ALTER TYPE "PaymentAttemptStatus" ADD VALUE IF NOT EXISTS 'RECONCILED';

CREATE TYPE "BookingChannel" AS ENUM ('ONLINE', 'PHONE_BOOKING', 'WALK_IN', 'FIXED');
CREATE TYPE "CenterPaymentMode" AS ENUM ('VIETQR_MANUAL', 'PAYOS_AUTO');
CREATE TYPE "CourtBlockType" AS ENUM ('MAINTENANCE', 'INTERNAL_EVENT');

ALTER TABLE "Booking" ADD COLUMN "channel" "BookingChannel" NOT NULL DEFAULT 'ONLINE';
ALTER TABLE "Booking" ADD COLUMN "guestPhone" TEXT;
ALTER TABLE "Booking" ADD COLUMN "checkInNote" TEXT;
ALTER TABLE "Booking" ADD COLUMN "checkedInAt" TIMESTAMPTZ(3);
ALTER TABLE "Booking" ADD COLUMN "checkedInBy" TEXT;
ALTER TABLE "Booking" ADD COLUMN "noShowAt" TIMESTAMPTZ(3);
ALTER TABLE "Booking" ADD COLUMN "billImageFileId" TEXT;
ALTER TABLE "Booking" ADD COLUMN "paymentApprovedBy" TEXT;
ALTER TABLE "Booking" ADD COLUMN "paymentApprovedAt" TIMESTAMPTZ(3);
ALTER TABLE "Booking" ADD COLUMN "paymentRejectedReason" TEXT;
ALTER TABLE "Booking" ADD COLUMN "forceCancelReason" TEXT;
ALTER TABLE "Booking" ADD COLUMN "forceCancelledBy" TEXT;

CREATE TABLE "CenterPaymentConfig" (
    "id" UUID NOT NULL,
    "centerId" UUID NOT NULL,
    "mode" "CenterPaymentMode" NOT NULL DEFAULT 'VIETQR_MANUAL',
    "bankBin" TEXT NOT NULL,
    "bankAccountNo" TEXT NOT NULL,
    "bankAccountName" TEXT NOT NULL,
    "payosClientId" TEXT,
    "payosApiKeyEnc" TEXT,
    "payosChecksumKeyEnc" TEXT,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "CenterPaymentConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CourtBlock" (
    "id" UUID NOT NULL,
    "centerId" UUID NOT NULL,
    "courtId" UUID NOT NULL,
    "type" "CourtBlockType" NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelledAt" TIMESTAMPTZ(3),

    CONSTRAINT "CourtBlock_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BookingAuditLog" (
    "id" UUID NOT NULL,
    "centerId" UUID NOT NULL,
    "bookingId" UUID,
    "action" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "reason" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BookingAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CenterPaymentConfig_centerId_key" ON "CenterPaymentConfig"("centerId");
CREATE INDEX "CourtBlock_centerId_startsAt_idx" ON "CourtBlock"("centerId", "startsAt");
CREATE INDEX "CourtBlock_courtId_startsAt_endsAt_idx" ON "CourtBlock"("courtId", "startsAt", "endsAt");
CREATE INDEX "BookingAuditLog_centerId_createdAt_idx" ON "BookingAuditLog"("centerId", "createdAt");
CREATE INDEX "BookingAuditLog_bookingId_createdAt_idx" ON "BookingAuditLog"("bookingId", "createdAt");

ALTER TABLE "CenterPaymentConfig" ADD CONSTRAINT "CenterPaymentConfig_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourtBlock" ADD CONSTRAINT "CourtBlock_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CourtBlock" ADD CONSTRAINT "CourtBlock_courtId_fkey" FOREIGN KEY ("courtId") REFERENCES "Court"("id") ON DELETE CASCADE ON UPDATE CASCADE;
