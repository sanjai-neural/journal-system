-- Guards for user management and the introduction of mandatory administrator 2FA. No data, no credentials.

-- The platform must always keep at least one active administrator. The application checks this too, with a friendlier
-- message; this trigger is the backstop for any other writer (scripts, manual SQL). It takes the same advisory lock as
-- the application so two simultaneous deactivations cannot each see "the other one is still active".
CREATE OR REPLACE FUNCTION fn_guard_last_active_admin() RETURNS trigger AS $$
BEGIN
  IF OLD."role" = 'ADMIN' AND OLD."isActive" AND (NEW."role" <> 'ADMIN' OR NOT NEW."isActive") THEN
    PERFORM pg_advisory_xact_lock(hashtext('journal-admin-guard'));
    IF NOT EXISTS (
      SELECT 1 FROM "User" WHERE "role" = 'ADMIN' AND "isActive" AND "id" <> OLD."id"
    ) THEN
      RAISE EXCEPTION 'Integrity error: the last active administrator cannot be deactivated or demoted.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_guard_last_active_admin
  BEFORE UPDATE OF "role", "isActive" ON "User"
  FOR EACH ROW EXECUTE FUNCTION fn_guard_last_active_admin();

-- Two-factor authentication is now mandatory for administrators. Sessions an administrator opened with a password alone,
-- before it existed, must not outlive the change: revoke them so the next sign-in goes through the second step.
UPDATE "UserSession" SET "isRevoked" = true
WHERE "isRevoked" = false AND "userId" IN (SELECT "id" FROM "User" WHERE "role" = 'ADMIN');
