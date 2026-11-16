-- Phases 5-7 — richer notification vocabulary (additive enum values only)
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'ASSIGNMENT_UPDATE';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'WITHDRAWAL_UPDATE';
