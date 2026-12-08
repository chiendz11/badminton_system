-- CreateTable
CREATE TABLE "PassInterestNotice" (
    "postId" UUID NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PassInterestNotice_pkey" PRIMARY KEY ("postId","userId")
);

-- AddForeignKey
ALTER TABLE "PassInterestNotice" ADD CONSTRAINT "PassInterestNotice_postId_fkey" FOREIGN KEY ("postId") REFERENCES "PassPost"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Interests that exist today were already announced.
INSERT INTO "PassInterestNotice" ("postId", "userId", "createdAt")
SELECT "postId", "userId", "createdAt" FROM "PassInterest"
ON CONFLICT DO NOTHING;
