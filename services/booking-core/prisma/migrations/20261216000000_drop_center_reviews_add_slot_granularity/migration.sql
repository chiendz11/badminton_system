DROP TABLE IF EXISTS "CenterReview";
ALTER TABLE "Center" ADD COLUMN "slotGranularity" INTEGER NOT NULL DEFAULT 60;
ALTER TABLE "Center" ADD CONSTRAINT "Center_slotGranularity_check" CHECK ("slotGranularity" IN (30, 60));
