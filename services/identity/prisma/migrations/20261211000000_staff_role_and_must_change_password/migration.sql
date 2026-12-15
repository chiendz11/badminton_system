ALTER TYPE "Role" ADD VALUE 'staff';
ALTER TABLE "User" ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
CREATE TABLE "StaffAssignment" (
  "userId" UUID PRIMARY KEY REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "centerId" UUID NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "assignedBy" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "StaffAssignment_centerId_active_idx" ON "StaffAssignment"("centerId", "active");
