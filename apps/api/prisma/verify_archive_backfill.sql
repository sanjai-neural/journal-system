-- Read-only verification of the volume/issue backfill (migrations 20261126090000..090200).
-- Run after `prisma migrate deploy`:  psql -d <database> -f prisma/verify_archive_backfill.sql
-- Every "must be 0" row has to be 0.
SELECT 'publications' AS check, count(*)::text AS value FROM "Publication"
UNION ALL SELECT 'publications with old volume/issue numbers', count(*)::text FROM "Publication" WHERE "volume" IS NOT NULL
UNION ALL SELECT 'publications attached by the backfill', count(*)::text FROM "Publication" WHERE "legacyBackfilledAt" IS NOT NULL
UNION ALL SELECT 'distinct old volume numbers', count(DISTINCT "volume")::text FROM "Publication"
UNION ALL SELECT 'distinct old volume/issue pairs', count(DISTINCT ("volume", "issue"))::text FROM "Publication" WHERE "volume" IS NOT NULL
UNION ALL SELECT 'volumes', count(*)::text FROM "Volume"
UNION ALL SELECT 'issues', count(*)::text FROM "Issue"
UNION ALL SELECT 'released issues', count(*)::text FROM "Issue" WHERE "releasedAt" IS NOT NULL
UNION ALL SELECT 'published articles (publishedAt set)', count(*)::text FROM "Publication" WHERE "publishedAt" IS NOT NULL
UNION ALL SELECT 'publicly visible articles under the new rule', count(*)::text
  FROM "Publication" p LEFT JOIN "Issue" i ON i."id" = p."issueId"
  WHERE p."publishedAt" IS NOT NULL
    AND (p."isOnlineFirst" OR (i."releasedAt" IS NOT NULL AND i."status" IN ('RELEASED', 'CLOSED')))
UNION ALL SELECT 'must be 0: published but no longer visible', count(*)::text
  FROM "Publication" p LEFT JOIN "Issue" i ON i."id" = p."issueId"
  WHERE p."publishedAt" IS NOT NULL AND NOT p."isOnlineFirst"
    AND (i."releasedAt" IS NULL OR i."status" NOT IN ('RELEASED', 'CLOSED'))
UNION ALL SELECT 'must be 0: old numbers but no issue (orphans)', count(*)::text
  FROM "Publication" WHERE "volume" IS NOT NULL AND "issueId" IS NULL AND "legacyBackfilledAt" IS NULL
UNION ALL SELECT 'must be 0: issue numbers disagree with the old numbers', count(*)::text
  FROM "Publication" p JOIN "Issue" i ON i."id" = p."issueId" JOIN "Volume" v ON v."id" = i."volumeId"
  WHERE p."legacyBackfilledAt" IS NOT NULL AND (v."number" <> p."volume" OR i."number" <> p."issue")
UNION ALL SELECT 'must be 0: attached without a position', count(*)::text
  FROM "Publication" WHERE "issueId" IS NOT NULL AND "orderInIssue" IS NULL
UNION ALL SELECT 'must be 0: empty backfilled issues', count(*)::text
  FROM "Issue" i WHERE NOT EXISTS (SELECT 1 FROM "Publication" p WHERE p."issueId" = i."id");

-- Volumes whose year could not come from a publication date (nothing published yet): please check these years.
SELECT v."number" AS "volume whose year came from the record's creation date", v."year"
FROM "Volume" v
WHERE NOT EXISTS (
  SELECT 1 FROM "Publication" p WHERE p."volume" = v."number" AND p."publishedAt" IS NOT NULL
)
ORDER BY v."number";
