-- CreateEnum
CREATE TYPE "audit_action" AS ENUM ('enrollment_granted', 'enrollment_revoked', 'teacher_assigned', 'teacher_revoked', 'question_permission_granted', 'question_permission_revoked', 'lesson_opened', 'lesson_closed');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "question_type" ADD VALUE 'multiple_choice';
ALTER TYPE "question_type" ADD VALUE 'short_answer';
ALTER TYPE "question_type" ADD VALUE 'matching';

-- AlterEnum
ALTER TYPE "user_status" ADD VALUE 'pending';

-- AlterTable
ALTER TABLE "attempt_answers" ADD COLUMN     "response" JSONB,
ALTER COLUMN "selected_option_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "course_teachers" ADD COLUMN     "can_manage_questions" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "lessons" ADD COLUMN     "quiz_question_count" INTEGER;

-- AlterTable
ALTER TABLE "question_options" ADD COLUMN     "match_content" TEXT,
ADD COLUMN     "match_id" UUID;

-- AlterTable
ALTER TABLE "questions" ADD COLUMN     "explanation" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "image_key" TEXT;

-- CreateTable
CREATE TABLE "quiz_drafts" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "lesson_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "question_ids" UUID[],
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quiz_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "action" "audit_action" NOT NULL,
    "actor_id" UUID,
    "course_id" UUID,
    "lesson_id" UUID,
    "target_user_id" UUID,
    "actor_name" TEXT,
    "course_name" TEXT,
    "lesson_title" TEXT,
    "target_name" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_quiz_drafts_user_id" ON "quiz_drafts"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "uniq_quiz_drafts_lesson_id_user_id" ON "quiz_drafts"("lesson_id", "user_id");

-- CreateIndex
CREATE INDEX "idx_audit_logs_created_at" ON "audit_logs"("created_at");

-- CreateIndex
CREATE INDEX "idx_audit_logs_course_id_created_at" ON "audit_logs"("course_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_audit_logs_lesson_id_created_at" ON "audit_logs"("lesson_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_audit_logs_actor_id" ON "audit_logs"("actor_id");

-- CreateIndex
CREATE INDEX "idx_audit_logs_target_user_id" ON "audit_logs"("target_user_id");

-- AddForeignKey
ALTER TABLE "quiz_drafts" ADD CONSTRAINT "fk_quiz_drafts_lessons" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_drafts" ADD CONSTRAINT "fk_quiz_drafts_users" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "fk_audit_logs_users_actor" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "fk_audit_logs_users_target" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "fk_audit_logs_courses" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "fk_audit_logs_lessons" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "lessons" ADD CONSTRAINT "chk_lessons_quiz_question_count" CHECK ("quiz_question_count" >= 1);

-- Bài đã mở trước khi có nhật ký vẫn phải có dòng lịch sử mở bài.
INSERT INTO "audit_logs" ("action", "actor_id", "course_id", "lesson_id", "actor_name", "course_name", "lesson_title", "created_at")
SELECT 'lesson_opened', l."opened_by", l."course_id", l."id", u."full_name", c."name", l."title", l."opened_at"
FROM "lessons" l JOIN "courses" c ON c."id" = l."course_id" LEFT JOIN "users" u ON u."id" = l."opened_by"
WHERE l."opened_at" IS NOT NULL;
