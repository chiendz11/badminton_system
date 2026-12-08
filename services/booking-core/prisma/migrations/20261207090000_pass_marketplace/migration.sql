-- Current booking owner (D4). Reservation.userId stays the original creator.
ALTER TABLE "Booking" ADD COLUMN "ownerUserId" TEXT;
ALTER TABLE "Booking" ADD COLUMN "ownerUserName" TEXT;
UPDATE "Booking" b
SET "ownerUserId" = r."userId", "ownerUserName" = r."userName"
FROM "Reservation" r
WHERE r."id" = b."reservationId";
ALTER TABLE "Booking" ALTER COLUMN "ownerUserId" SET NOT NULL;
ALTER TABLE "Booking" ALTER COLUMN "ownerUserName" SET NOT NULL;
CREATE INDEX "Booking_ownerUserId_idx" ON "Booking"("ownerUserId");

-- CreateEnum
CREATE TYPE "PassPostStatus" AS ENUM ('ACTIVE', 'SOLD', 'EXPIRED', 'CANCELLED');

-- CreateTable
CREATE TABLE "PassPost" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "centerId" UUID NOT NULL,
    "bookingDate" TEXT NOT NULL,
    "sellerUserId" TEXT NOT NULL,
    "resalePrice" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'VND',
    "description" TEXT,
    "status" "PassPostStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "idempotencyKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "closedAt" TIMESTAMPTZ(3),

    CONSTRAINT "PassPost_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PassPost_resalePrice_check" CHECK ("resalePrice" >= 0),
    CONSTRAINT "PassPost_currency_check" CHECK ("currency" = 'VND'),
    CONSTRAINT "PassPost_version_check" CHECK ("version" >= 1)
);

-- CreateTable
CREATE TABLE "PassInterest" (
    "postId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PassInterest_pkey" PRIMARY KEY ("postId","userId")
);

-- CreateTable
CREATE TABLE "PassTransfer" (
    "id" UUID NOT NULL,
    "postId" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PassTransfer_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PassTransfer_self_check" CHECK ("fromUserId" <> "toUserId")
);

-- CreateIndex
CREATE UNIQUE INDEX "PassPost_sellerUserId_idempotencyKey_key" ON "PassPost"("sellerUserId", "idempotencyKey");
CREATE INDEX "PassPost_status_expiresAt_idx" ON "PassPost"("status", "expiresAt");
CREATE INDEX "PassPost_status_createdAt_idx" ON "PassPost"("status", "createdAt");
CREATE INDEX "PassPost_centerId_bookingDate_status_idx" ON "PassPost"("centerId", "bookingDate", "status");
CREATE INDEX "PassPost_bookingId_idx" ON "PassPost"("bookingId");
CREATE INDEX "PassPost_sellerUserId_createdAt_idx" ON "PassPost"("sellerUserId", "createdAt");
-- D5: at most one ACTIVE post per booking; closed posts do not block reposting.
CREATE UNIQUE INDEX "PassPost_one_active_per_booking" ON "PassPost"("bookingId") WHERE "status" = 'ACTIVE';
CREATE INDEX "PassInterest_postId_createdAt_idx" ON "PassInterest"("postId", "createdAt");
CREATE UNIQUE INDEX "PassTransfer_postId_key" ON "PassTransfer"("postId");
CREATE UNIQUE INDEX "PassTransfer_fromUserId_idempotencyKey_key" ON "PassTransfer"("fromUserId", "idempotencyKey");
CREATE INDEX "PassTransfer_bookingId_idx" ON "PassTransfer"("bookingId");

-- AddForeignKey
ALTER TABLE "PassPost" ADD CONSTRAINT "PassPost_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PassInterest" ADD CONSTRAINT "PassInterest_postId_fkey" FOREIGN KEY ("postId") REFERENCES "PassPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PassTransfer" ADD CONSTRAINT "PassTransfer_postId_fkey" FOREIGN KEY ("postId") REFERENCES "PassPost"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PassTransfer" ADD CONSTRAINT "PassTransfer_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
