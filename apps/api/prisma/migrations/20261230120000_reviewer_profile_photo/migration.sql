-- Additive and nullable: existing reviewer accounts are untouched and simply have no photo yet.
ALTER TABLE "EvaluatorExpertise" ADD COLUMN "photoFileKey" VARCHAR(500);
