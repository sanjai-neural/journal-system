-- Public evaluator applications (apply -> admin approves -> normal invitation). Schema only: no data, no credentials.

-- CreateEnum
CREATE TYPE "ApplicationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateTable
CREATE TABLE "EvaluatorApplication" (
    "id" VARCHAR(36) NOT NULL,
    "firstName" VARCHAR(100) NOT NULL,
    "lastName" VARCHAR(100) NOT NULL,
    "email" VARCHAR(255) NOT NULL,
    "affiliation" VARCHAR(255) NOT NULL,
    "discipline" VARCHAR(100) NOT NULL,
    "keywords" TEXT[],
    "orcid" VARCHAR(19),
    "cvFileKey" VARCHAR(500) NOT NULL,
    "cvFileName" VARCHAR(255) NOT NULL,
    "cvFileSizeBytes" INTEGER NOT NULL,
    "cvChecksum" VARCHAR(64) NOT NULL,
    "conflictDeclaration" BOOLEAN NOT NULL,
    "declaredAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "ApplicationStatus" NOT NULL DEFAULT 'PENDING',
    "reviewerNotes" TEXT,
    "reviewedById" VARCHAR(36),
    "reviewedAt" TIMESTAMPTZ,
    "invitationId" VARCHAR(36),
    "submittedFromIp" VARCHAR(45),
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "EvaluatorApplication_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EvaluatorApplication_invitationId_key" ON "EvaluatorApplication"("invitationId");
CREATE INDEX "EvaluatorApplication_status_createdAt_idx" ON "EvaluatorApplication"("status", "createdAt" DESC);
CREATE INDEX "EvaluatorApplication_email_idx" ON "EvaluatorApplication"("email");

-- AddForeignKey
ALTER TABLE "EvaluatorApplication" ADD CONSTRAINT "EvaluatorApplication_reviewedById_fkey"
  FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "EvaluatorApplication" ADD CONSTRAINT "EvaluatorApplication_invitationId_fkey"
  FOREIGN KEY ("invitationId") REFERENCES "InvitationToken"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Integrity rules enforced by the database itself (defence in depth behind the API validation)
ALTER TABLE "EvaluatorApplication" ADD CONSTRAINT "chk_application_email_lowercase" CHECK ("email" = lower("email"));
ALTER TABLE "EvaluatorApplication" ADD CONSTRAINT "chk_application_keywords_count" CHECK (cardinality("keywords") BETWEEN 1 AND 10);
ALTER TABLE "EvaluatorApplication" ADD CONSTRAINT "chk_application_declaration_given" CHECK ("conflictDeclaration" = true);
ALTER TABLE "EvaluatorApplication" ADD CONSTRAINT "chk_application_orcid_format"
  CHECK ("orcid" IS NULL OR "orcid" ~ '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$');
ALTER TABLE "EvaluatorApplication" ADD CONSTRAINT "chk_application_decision_consistency" CHECK (
  ("status" = 'PENDING' AND "reviewedAt" IS NULL AND "reviewedById" IS NULL)
  OR ("status" <> 'PENDING' AND "reviewedAt" IS NOT NULL)
);

-- At most one open application per e-mail address (blocks duplicate flooding of the review queue)
CREATE UNIQUE INDEX "idx_one_pending_application_per_email" ON "EvaluatorApplication"("email") WHERE "status" = 'PENDING';

-- A decision is final: once approved or rejected, the verdict, its timestamp, its notes and its author cannot change.
-- (Setting reviewedById to NULL is still allowed: that is the ON DELETE SET NULL action when an admin account is removed.)
CREATE OR REPLACE FUNCTION fn_guard_application_decision() RETURNS trigger AS $$
BEGIN
  IF OLD."status" <> 'PENDING' THEN
    IF NEW."status" IS DISTINCT FROM OLD."status"
       OR NEW."reviewedAt" IS DISTINCT FROM OLD."reviewedAt"
       OR NEW."reviewerNotes" IS DISTINCT FROM OLD."reviewerNotes"
       OR (NEW."reviewedById" IS NOT NULL AND NEW."reviewedById" IS DISTINCT FROM OLD."reviewedById") THEN
      RAISE EXCEPTION 'Security error: a decided evaluator application is immutable.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_application_decision
  BEFORE UPDATE ON "EvaluatorApplication"
  FOR EACH ROW EXECUTE FUNCTION fn_guard_application_decision();
