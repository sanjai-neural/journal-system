-- Read-only verification after migrations 20261127090000..090100:
--   psql -d <database> -f prisma/verify_direct_publication.sql
SELECT 'papers' AS check, count(*)::text AS value FROM "Paper"
UNION ALL SELECT 'papers on the peer-reviewed path', count(*)::text FROM "Paper" WHERE "reviewPath" = 'PEER_REVIEWED'
UNION ALL SELECT 'papers on the editorial direct path', count(*)::text FROM "Paper" WHERE "reviewPath" = 'EDITORIAL_DIRECT'
UNION ALL SELECT 'editorial decisions', count(*)::text FROM "EditorialDecision"
UNION ALL SELECT 'decisions with basis PEER_REVIEW', count(*)::text FROM "EditorialDecision" WHERE "basis" = 'PEER_REVIEW'
UNION ALL SELECT 'papers in production or published', count(*)::text FROM "Paper" WHERE "status" IN ('IN_PRODUCTION', 'PUBLISHED')
UNION ALL SELECT 'must be 0: decisions that contradict their basis', count(*)::text FROM "EditorialDecision"
  WHERE ("basis" = 'PEER_REVIEW' AND ("reviewRoundId" IS NULL OR "directReason" IS NOT NULL))
     OR ("basis" = 'EDITORIAL_DIRECT' AND ("reviewRoundId" IS NOT NULL OR "directReason" IS NULL))
UNION ALL SELECT 'check: in production without the evidence publication now needs', count(*)::text FROM "Paper"
  WHERE "status" = 'IN_PRODUCTION' AND NOT fn_publication_evidence_ok("id", "reviewPath");

-- Papers counted by the last row could not be published until their evidence is complete. List them:
SELECT "paperCode" AS "in production without evidence" FROM "Paper"
WHERE "status" = 'IN_PRODUCTION' AND NOT fn_publication_evidence_ok("id", "reviewPath") ORDER BY 1;
