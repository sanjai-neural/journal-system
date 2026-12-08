-- Evaluator continuity (docs/EVALUATOR_CONTINUITY_DESIGN.md §2.3, §2.5): one new DecisionBasis value for an
-- admin ending a paper outright (REJECT) at some stage short of a completed round.
--
-- This value is added ALONE, in its own migration: Postgres cannot use a newly-added enum value inside the
-- same transaction that added it (ALTER TYPE ... ADD VALUE only takes effect once that transaction commits),
-- and each Prisma migration runs in its own transaction. The CHECK constraint that references this value
-- (chk_editorial_decision_basis) is amended in the next migration, after this one has committed.
ALTER TYPE "DecisionBasis" ADD VALUE 'ADMIN_TERMINATED';
