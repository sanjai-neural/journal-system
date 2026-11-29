-- Recent-2FA step-up for sensitive admin actions: one nullable column, additive, no backfill needed (every
-- existing session simply has no recent step-up yet, which is the correct, safe starting state).
ALTER TABLE "UserSession" ADD COLUMN "stepUpVerifiedAt" TIMESTAMPTZ;
