-- AlterTable
ALTER TABLE "PaperVersion" ADD COLUMN     "supplementaryFileKey" VARCHAR(500),
ADD COLUMN     "supplementaryFileName" VARCHAR(255),
ADD COLUMN     "supplementarySizeBytes" INTEGER;
