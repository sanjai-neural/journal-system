-- On its own: PostgreSQL cannot use a new enum value in the transaction that adds it.
ALTER TYPE "PaperStatus" ADD VALUE IF NOT EXISTS 'PAID_AWAITING_PUBLICATION' AFTER 'ACCEPTED';
