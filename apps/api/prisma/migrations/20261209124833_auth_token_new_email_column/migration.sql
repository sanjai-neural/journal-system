-- Polish batch 1, item 2 (change-email, signed-in): the pending new address a verification link is for.
-- Nullable and only ever populated for AuthToken.type = 'EMAIL_CHANGE' (every other type leaves it NULL).
ALTER TABLE "AuthToken" ADD COLUMN "newEmail" VARCHAR(255);
