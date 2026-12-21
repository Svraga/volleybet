ALTER TABLE "League"
  ADD COLUMN "mandatoryFee" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "registrationsClosed" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "closedAt" TIMESTAMP(3),
  ADD COLUMN "archivedAt" TIMESTAMP(3),
  ADD CONSTRAINT "League_archive_requires_closure" CHECK ("archivedAt" IS NULL OR "archivedAt" >= "closedAt" AND "closedAt" IS NOT NULL);

ALTER TABLE "MatchDay" ADD COLUMN "mandatoryFee" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "LeagueMember" ADD COLUMN "activeSince" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "LeagueMember" SET "activeSince" = "createdAt";
