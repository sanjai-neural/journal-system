-- Editorial direct publication: schema only, additive. Every existing paper becomes PEER_REVIEWED and every existing
-- decision PEER_REVIEW through the column defaults; no other value is written.

CREATE TYPE "ReviewPath" AS ENUM ('PEER_REVIEWED', 'EDITORIAL_DIRECT');
CREATE TYPE "DecisionBasis" AS ENUM ('PEER_REVIEW', 'EDITORIAL_DIRECT');
CREATE TYPE "ArticleType" AS ENUM ('RESEARCH', 'EDITORIAL', 'INVITED', 'COMMENTARY', 'PROCEEDINGS', 'CORRECTION', 'OTHER');

ALTER TYPE "RoundStatus" ADD VALUE 'CANCELLED';

ALTER TABLE "Paper"
  ADD COLUMN "reviewPath" "ReviewPath" NOT NULL DEFAULT 'PEER_REVIEWED',
  ADD COLUMN "articleType" "ArticleType";

ALTER TABLE "EditorialDecision"
  ADD COLUMN "basis" "DecisionBasis" NOT NULL DEFAULT 'PEER_REVIEW',
  ADD COLUMN "directReason" TEXT,
  ALTER COLUMN "reviewRoundId" DROP NOT NULL;

CREATE INDEX "Paper_reviewPath_idx" ON "Paper"("reviewPath");
