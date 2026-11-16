-- Per-evaluator deadline-reminder preference (days before a review deadline). NULL = use the journal default.
-- Schema only; existing triggers and constraints on every other table are untouched.
ALTER TABLE "EvaluatorExpertise" ADD COLUMN "reminderLeadDays" INTEGER;
ALTER TABLE "EvaluatorExpertise" ADD CONSTRAINT "chk_evaluator_reminder_lead_days"
  CHECK ("reminderLeadDays" IS NULL OR "reminderLeadDays" BETWEEN 1 AND 14);
