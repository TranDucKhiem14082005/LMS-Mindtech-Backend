-- AlterEnum
ALTER TYPE "notification_type" ADD VALUE 'essay_graded';

-- AlterEnum
ALTER TYPE "question_type" ADD VALUE 'fill_blank';
ALTER TYPE "question_type" ADD VALUE 'ordering';
ALTER TYPE "question_type" ADD VALUE 'true_false_group';
ALTER TYPE "question_type" ADD VALUE 'essay';

-- AlterTable
ALTER TABLE "course_teachers" ALTER COLUMN "can_manage_questions" SET DEFAULT true;

-- Giáo viên đang được phân công cũng soạn được câu hỏi ngay, Admin tắt được từng người.
UPDATE "course_teachers" SET "can_manage_questions" = true WHERE "revoked_at" IS NULL;

-- AlterTable
ALTER TABLE "quiz_attempts" ADD COLUMN "pending_count" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "attempt_answers" ALTER COLUMN "is_correct" DROP NOT NULL,
ADD COLUMN "earned_points" INTEGER,
ADD COLUMN "feedback" TEXT NOT NULL DEFAULT '',
ADD COLUMN "graded_at" TIMESTAMPTZ(3),
ADD COLUMN "graded_by" UUID;

-- AddForeignKey
ALTER TABLE "attempt_answers" ADD CONSTRAINT "fk_attempt_answers_users_graded_by" FOREIGN KEY ("graded_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hàng chờ chấm và danh sách đã chấm chỉ là phần rất nhỏ của bảng.
CREATE INDEX "idx_attempt_answers_pending" ON "attempt_answers" ("attempt_id") WHERE "is_correct" IS NULL;
CREATE INDEX "idx_attempt_answers_graded_at" ON "attempt_answers" ("graded_at") WHERE "graded_at" IS NOT NULL;
