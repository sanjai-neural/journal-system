-- Release e-mails become an outbox: the row is written in the release transaction and claimed just before sending, so a
-- restart still sends what nobody claimed, and a claimed row is never sent again. Schema only.
-- "recipientName" needs no default: "ReleaseEmail" cannot hold rows yet (nothing wrote to it before this migration set).

ALTER TABLE "ReleaseEmail" ADD COLUMN "recipientName" VARCHAR(255) NOT NULL;
ALTER TABLE "ReleaseEmail" ADD COLUMN "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "ReleaseEmail" ALTER COLUMN "claimedAt" DROP DEFAULT;
ALTER TABLE "ReleaseEmail" ALTER COLUMN "claimedAt" DROP NOT NULL;

-- The sender looks only for rows nobody has claimed yet.
CREATE INDEX "idx_release_email_unclaimed" ON "ReleaseEmail" ("createdAt") WHERE "claimedAt" IS NULL;
