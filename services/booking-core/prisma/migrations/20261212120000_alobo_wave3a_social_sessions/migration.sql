-- Wave 3A: Flow 12 SocialSession & SocialParticipant (Xé vé / Giao lưu theo đầu người)
CREATE TYPE "SocialSessionHostType" AS ENUM ('CENTER', 'PLAYER');
CREATE TYPE "SocialSessionPaymentMode" AS ENUM ('PREPAID_QR', 'PAY_AT_COURT');
CREATE TYPE "SocialSessionStatus" AS ENUM ('OPEN', 'FULL', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE "SocialParticipantGender" AS ENUM ('MALE', 'FEMALE');
CREATE TYPE "SocialParticipantStatus" AS ENUM ('PENDING_PAYMENT', 'CONFIRMED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW');
CREATE TYPE "SocialParticipantPaymentStatus" AS ENUM ('UNPAID', 'PAID');

CREATE TABLE "SocialSession" (
    "id" UUID NOT NULL,
    "hostType" "SocialSessionHostType" NOT NULL,
    "hostUserId" TEXT NOT NULL,
    "hostDisplayName" TEXT NOT NULL,
    "centerId" UUID NOT NULL,
    "bookingId" UUID,
    "courtBlockIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "courtNames" TEXT[] NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "skillLevel" TEXT NOT NULL DEFAULT 'ALL',
    "maxPlayers" INTEGER NOT NULL,
    "reservedSpots" INTEGER NOT NULL DEFAULT 0,
    "feeMale" INTEGER NOT NULL,
    "feeFemale" INTEGER NOT NULL,
    "paymentMode" "SocialSessionPaymentMode" NOT NULL,
    "hostQrBankCode" TEXT,
    "hostQrAccountNumber" TEXT,
    "hostQrAccountName" TEXT,
    "hostQrImageUrl" TEXT,
    "freeCancelBeforeHours" INTEGER NOT NULL DEFAULT 6,
    "status" "SocialSessionStatus" NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SocialSession_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SocialParticipant" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "phone" TEXT,
    "gender" "SocialParticipantGender" NOT NULL,
    "spotsCount" INTEGER NOT NULL DEFAULT 1,
    "totalFee" INTEGER NOT NULL,
    "status" "SocialParticipantStatus" NOT NULL,
    "paymentStatus" "SocialParticipantPaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "paymentExpiresAt" TIMESTAMPTZ(3),
    "paymentConfirmedAt" TIMESTAMPTZ(3),
    "checkedInAt" TIMESTAMPTZ(3),
    "cancelledAt" TIMESTAMPTZ(3),
    "lateCancel" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SocialParticipant_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SocialSession_bookingId_key" ON "SocialSession"("bookingId");
CREATE INDEX "SocialSession_status_startsAt_idx" ON "SocialSession"("status", "startsAt");
CREATE INDEX "SocialSession_centerId_startsAt_idx" ON "SocialSession"("centerId", "startsAt");
CREATE INDEX "SocialSession_hostUserId_createdAt_idx" ON "SocialSession"("hostUserId", "createdAt");

CREATE UNIQUE INDEX "SocialParticipant_sessionId_userId_key" ON "SocialParticipant"("sessionId", "userId");
CREATE INDEX "SocialParticipant_userId_status_idx" ON "SocialParticipant"("userId", "status");
CREATE INDEX "SocialParticipant_sessionId_status_paymentExpiresAt_idx" ON "SocialParticipant"("sessionId", "status", "paymentExpiresAt");

ALTER TABLE "SocialSession" ADD CONSTRAINT "SocialSession_centerId_fkey" FOREIGN KEY ("centerId") REFERENCES "Center"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SocialSession" ADD CONSTRAINT "SocialSession_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "SocialParticipant" ADD CONSTRAINT "SocialParticipant_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "SocialSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;
