-- Backfill: turn the typed Publication."volume" / "issue" numbers into Volume and Issue records.
--
-- Owner's decision (2026-11-26, docs/ARCHIVE_SETTINGS_DESIGN.md): this runs as a migration. Every value is derived from
-- existing rows; nothing is invented or seeded and there are no credentials. publishedAt, doi, articleNumber, the page
-- range and the old columns are never written.
--
-- Idempotent: only rows not yet attached AND never backfilled are touched ("legacyBackfilledAt" stops a later re-run from
-- putting back an article an editor has since removed from its issue), and existing volumes and issues are left alone.

-- One volume per old volume number. Year: of its earliest publication date; if nothing in it is published yet, of the
-- earliest record (the report lists those volumes so an editor can check them).
INSERT INTO "Volume" ("id", "number", "year", "status")
SELECT gen_random_uuid()::text,
       p."volume",
       EXTRACT(YEAR FROM (COALESCE(MIN(p."publishedAt"), MIN(p."createdAt")) AT TIME ZONE 'UTC'))::int,
       'OPEN'
FROM "Publication" p
WHERE p."volume" IS NOT NULL AND p."issue" IS NOT NULL
  AND p."issueId" IS NULL AND p."legacyBackfilledAt" IS NULL
GROUP BY p."volume"
ON CONFLICT ("number") DO NOTHING;

-- One issue per old (volume, issue). RELEASED when anything in it is already published (released at the earliest of those
-- dates), so that no published article can disappear from the archive; otherwise OPEN.
INSERT INTO "Issue" ("id", "volumeId", "number", "status", "releasedAt")
SELECT gen_random_uuid()::text,
       v."id",
       p."issue",
       CASE WHEN COUNT(p."publishedAt") > 0 THEN 'RELEASED'::"IssueStatus" ELSE 'OPEN'::"IssueStatus" END,
       MIN(p."publishedAt")
FROM "Publication" p
JOIN "Volume" v ON v."number" = p."volume"
WHERE p."issue" IS NOT NULL AND p."issueId" IS NULL AND p."legacyBackfilledAt" IS NULL
GROUP BY v."id", p."issue"
ON CONFLICT ("volumeId", "number") DO NOTHING;

-- Attach each article and give it a position: by first page, then publication date.
WITH pending AS (
  SELECT p."id",
         i."id" AS "issueId",
         ROW_NUMBER() OVER (
           PARTITION BY i."id"
           ORDER BY p."startPage" ASC NULLS LAST, p."publishedAt" ASC NULLS LAST, p."createdAt" ASC, p."id" ASC
         ) + COALESCE((SELECT MAX(x."orderInIssue") FROM "Publication" x WHERE x."issueId" = i."id"), 0) AS "position"
  FROM "Publication" p
  JOIN "Volume" v ON v."number" = p."volume"
  JOIN "Issue" i ON i."volumeId" = v."id" AND i."number" = p."issue"
  WHERE p."issueId" IS NULL AND p."legacyBackfilledAt" IS NULL
)
UPDATE "Publication" p
SET "issueId" = pending."issueId",
    "orderInIssue" = pending."position",
    "legacyBackfilledAt" = CURRENT_TIMESTAMP
FROM pending
WHERE p."id" = pending."id";
