-- AlterTable
ALTER TABLE "courses" ADD COLUMN     "curriculum" JSONB,
ADD COLUMN     "session_count" INTEGER,
ADD COLUMN     "session_minutes" INTEGER;
