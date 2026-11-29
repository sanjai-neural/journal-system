-- Reminder-sweep race fix (raw SQL, schema-only): a partial unique index over the four reminder-related
-- AuditLog actions, so "log it only if nobody already did" (AuditService.claim) is enforced atomically by
-- the database instead of racily by an application-level check-then-insert. Scoped by WHERE to only these
-- four actions, so every other (unrelated) audit action is completely unaffected.
-- Verified before this migration: no existing duplicate (action, entityId, kind) rows in journal_db,
-- journal_test_db or journal_e2e_test_db for these four actions.
CREATE UNIQUE INDEX "idx_reminder_log_claim" ON "AuditLog" (
  action,
  "entityId",
  (COALESCE(details ->> 'kind', ''))
)
WHERE action IN (
  'REVIEW_INVITATION_EXPIRED',
  'REVIEW_REMINDER_SENT',
  'REVIEW_OVERDUE_NOTICED',
  'REVISION_REMINDER_SENT'
);
