-- Polish batch 1, item 2 (change-email, signed-in): one new AuthToken type for a pending e-mail change,
-- reusing the existing single-use-token pattern that EMAIL_VERIFICATION/PASSWORD_RESET already use.
--
-- This value is added ALONE, in its own migration, matching this project's established practice (see
-- 20261208094500_decision_basis_admin_terminated): Postgres cannot use a newly-added enum value inside the
-- same transaction that added it, and each Prisma migration runs in its own transaction. The AuthToken column
-- that carries the requested new address is added in the next migration, after this one has committed.
ALTER TYPE "AuthTokenType" ADD VALUE 'EMAIL_CHANGE';
