-- Payment state of a CONFIRMED booking (BR-22: CONFIRMED does not mean paid).
CREATE TYPE "BookingPaymentStatus" AS ENUM ('UNPAID', 'PAID');
ALTER TABLE "Booking" ADD COLUMN "paymentStatus" "BookingPaymentStatus" NOT NULL DEFAULT 'UNPAID';
ALTER TABLE "Booking" ADD COLUMN "paidAt" TIMESTAMPTZ(3);

-- CreateEnum
CREATE TYPE "PaymentAttemptStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED', 'EXPIRED', 'REQUIRES_RECONCILIATION');
CREATE TYPE "PaymentEventResult" AS ENUM ('SUCCEEDED', 'FAILED');

-- Provider order codes come from a sequence so they never collide (PayOS
-- requires a positive integer <= 9007199254740991).
CREATE SEQUENCE "PaymentAttempt_orderCode_seq" AS BIGINT START WITH 100001 MINVALUE 1 MAXVALUE 9007199254740991 NO CYCLE;

-- CreateTable
CREATE TABLE "PaymentAttempt" (
    "id" UUID NOT NULL,
    "bookingId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'VND',
    "status" "PaymentAttemptStatus" NOT NULL DEFAULT 'PENDING',
    "providerOrderCode" BIGINT NOT NULL,
    "checkoutUrl" TEXT,
    "providerPaymentLinkId" TEXT,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "idempotencyKey" TEXT,
    "fingerprint" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "settledAt" TIMESTAMPTZ(3),

    CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PaymentAttempt_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "PaymentAttempt_currency_check" CHECK ("currency" = 'VND'),
    CONSTRAINT "PaymentAttempt_orderCode_check" CHECK ("providerOrderCode" > 0)
);

-- CreateTable
CREATE TABLE "PaymentProviderEvent" (
    "id" UUID NOT NULL,
    "providerEventId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "attemptId" UUID NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "result" "PaymentEventResult" NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "occurredAt" TIMESTAMPTZ(3) NOT NULL,
    "outcome" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentProviderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PaymentAttempt_providerOrderCode_key" ON "PaymentAttempt"("providerOrderCode");
CREATE UNIQUE INDEX "PaymentAttempt_userId_idempotencyKey_key" ON "PaymentAttempt"("userId", "idempotencyKey");
CREATE INDEX "PaymentAttempt_bookingId_status_idx" ON "PaymentAttempt"("bookingId", "status");
CREATE INDEX "PaymentAttempt_status_expiresAt_idx" ON "PaymentAttempt"("status", "expiresAt");
-- At most one open checkout per booking.
CREATE UNIQUE INDEX "PaymentAttempt_one_pending_per_booking" ON "PaymentAttempt"("bookingId") WHERE "status" = 'PENDING';
CREATE UNIQUE INDEX "PaymentProviderEvent_providerEventId_key" ON "PaymentProviderEvent"("providerEventId");
CREATE INDEX "PaymentProviderEvent_attemptId_idx" ON "PaymentProviderEvent"("attemptId");

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentProviderEvent" ADD CONSTRAINT "PaymentProviderEvent_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "PaymentAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
