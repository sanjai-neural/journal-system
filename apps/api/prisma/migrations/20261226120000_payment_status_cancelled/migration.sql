-- On its own: PostgreSQL cannot use a new enum value in the transaction that adds it.
ALTER TYPE "PaymentStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';
