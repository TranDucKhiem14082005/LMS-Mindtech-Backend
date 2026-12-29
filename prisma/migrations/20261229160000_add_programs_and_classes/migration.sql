-- CreateEnum
CREATE TYPE "course_level" AS ENUM ('basic', 'intermediate', 'advanced');

-- CreateEnum
CREATE TYPE "class_status" AS ENUM ('upcoming', 'active', 'finished');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "audit_action" ADD VALUE 'class_teacher_assigned';
ALTER TYPE "audit_action" ADD VALUE 'class_teacher_removed';
ALTER TYPE "audit_action" ADD VALUE 'student_class_changed';

-- AlterTable
ALTER TABLE "courses" ADD COLUMN     "grade_from" INTEGER,
ADD COLUMN     "grade_to" INTEGER,
ADD COLUMN     "level" "course_level",
ADD COLUMN     "position" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "previous_course_id" UUID,
ADD COLUMN     "program_id" UUID;

-- AlterTable
ALTER TABLE "enrollments" ADD COLUMN     "class_id" UUID,
ADD COLUMN     "transferred_to_id" UUID;

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "class_id" UUID,
ADD COLUMN     "class_name" TEXT;

-- CreateTable
CREATE TABLE "programs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "position" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "course_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "status" "class_status" NOT NULL DEFAULT 'upcoming',
    "start_date" DATE,
    "end_date" DATE,
    "note" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "classes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_teachers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "class_id" UUID NOT NULL,
    "teacher_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "class_teachers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_lessons" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "class_id" UUID NOT NULL,
    "lesson_id" UUID NOT NULL,
    "opened_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opened_by" UUID,

    CONSTRAINT "class_lessons_pkey" PRIMARY KEY ("id")
);

-- Mỗi danh mục cũ thành một chương trình; khóa chưa xếp thứ tự đứng sau khóa đã xếp.
INSERT INTO "programs" ("name", "position")
SELECT c."category", row_number() OVER (ORDER BY c."category") FROM (SELECT DISTINCT "category" FROM "courses" WHERE "category" IS NOT NULL) c;
UPDATE "courses" c SET "program_id" = p."id" FROM "programs" p WHERE p."name" = c."category";
UPDATE "courses" c SET "position" = o."position" FROM (
  SELECT "id", 1000 + row_number() OVER (PARTITION BY "program_id" ORDER BY "name", "id") AS "position" FROM "courses"
) o WHERE o."id" = c."id";

-- Khóa đã vận hành trước khi có lớp được gom vào một lớp, giữ nguyên giáo viên, học sinh và bài đã mở.
INSERT INTO "classes" ("course_id", "name", "status", "note")
SELECT c."id", 'Lớp 1', (CASE WHEN c."status" = 'inactive' THEN 'finished' ELSE 'active' END)::"class_status",
  'Tạo tự động từ dữ liệu có trước khi quản lý theo lớp.'
FROM "courses" c
WHERE EXISTS (SELECT 1 FROM "course_teachers" t WHERE t."course_id" = c."id" AND t."revoked_at" IS NULL)
  OR EXISTS (SELECT 1 FROM "enrollments" e WHERE e."course_id" = c."id" AND e."status" IN ('granted', 'revoked'))
  OR EXISTS (SELECT 1 FROM "lessons" l WHERE l."course_id" = c."id" AND l."opened_at" IS NOT NULL);
INSERT INTO "class_teachers" ("class_id", "teacher_id", "created_at")
SELECT k."id", t."teacher_id", t."granted_at" FROM "classes" k JOIN "course_teachers" t ON t."course_id" = k."course_id" AND t."revoked_at" IS NULL;
INSERT INTO "class_lessons" ("class_id", "lesson_id", "opened_at", "opened_by")
SELECT k."id", l."id", l."opened_at", l."opened_by" FROM "classes" k JOIN "lessons" l ON l."course_id" = k."course_id" AND l."opened_at" IS NOT NULL;
UPDATE "enrollments" e SET "class_id" = k."id" FROM "classes" k WHERE k."course_id" = e."course_id" AND e."status" IN ('granted', 'revoked');
UPDATE "audit_logs" a SET "class_id" = k."id", "class_name" = k."name"
FROM "classes" k WHERE k."course_id" = a."course_id" AND a."action" IN ('lesson_opened', 'lesson_closed');

-- DropForeignKey
ALTER TABLE "lessons" DROP CONSTRAINT "fk_lessons_users";

-- DropIndex
DROP INDEX "idx_lessons_opened_by";

-- AlterTable
ALTER TABLE "courses" DROP COLUMN "category";
ALTER TABLE "lessons" DROP COLUMN "opened_at", DROP COLUMN "opened_by";

-- CreateIndex
CREATE INDEX "idx_classes_course_id_status" ON "classes"("course_id", "status");

-- CreateIndex
CREATE INDEX "idx_class_teachers_teacher_id" ON "class_teachers"("teacher_id");

-- CreateIndex
CREATE UNIQUE INDEX "uniq_class_teachers_class_id_teacher_id" ON "class_teachers"("class_id", "teacher_id");

-- CreateIndex
CREATE INDEX "idx_class_lessons_lesson_id" ON "class_lessons"("lesson_id");

-- CreateIndex
CREATE INDEX "idx_class_lessons_opened_by" ON "class_lessons"("opened_by");

-- CreateIndex
CREATE UNIQUE INDEX "uniq_class_lessons_class_id_lesson_id" ON "class_lessons"("class_id", "lesson_id");

-- CreateIndex
CREATE INDEX "idx_courses_program_id_position" ON "courses"("program_id", "position");

-- CreateIndex
CREATE INDEX "idx_courses_previous_course_id" ON "courses"("previous_course_id");

-- CreateIndex
CREATE INDEX "idx_enrollments_class_id" ON "enrollments"("class_id");

-- CreateIndex
CREATE INDEX "idx_enrollments_transferred_to_id" ON "enrollments"("transferred_to_id");

-- CreateIndex
CREATE INDEX "idx_audit_logs_class_id" ON "audit_logs"("class_id");

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "fk_courses_programs" FOREIGN KEY ("program_id") REFERENCES "programs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "courses" ADD CONSTRAINT "fk_courses_courses_previous" FOREIGN KEY ("previous_course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "fk_classes_courses" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_teachers" ADD CONSTRAINT "fk_class_teachers_classes" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_teachers" ADD CONSTRAINT "fk_class_teachers_users" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_lessons" ADD CONSTRAINT "fk_class_lessons_classes" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_lessons" ADD CONSTRAINT "fk_class_lessons_lessons" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_lessons" ADD CONSTRAINT "fk_class_lessons_users" FOREIGN KEY ("opened_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "fk_enrollments_classes" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "enrollments" ADD CONSTRAINT "fk_enrollments_enrollments_transferred_to" FOREIGN KEY ("transferred_to_id") REFERENCES "enrollments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "fk_audit_logs_classes" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE SET NULL ON UPDATE CASCADE;


CREATE UNIQUE INDEX "uniq_programs_name" ON "programs" (lower("name"));
CREATE UNIQUE INDEX "uniq_classes_course_id_name" ON "classes" ("course_id", lower("name"));

ALTER TABLE "courses" ADD CONSTRAINT "chk_courses_grades" CHECK (
  ("grade_from" IS NULL OR "grade_from" BETWEEN 1 AND 12) AND ("grade_to" IS NULL OR "grade_to" BETWEEN "grade_from" AND 12));
ALTER TABLE "classes" ADD CONSTRAINT "chk_classes_dates" CHECK ("end_date" >= "start_date");
