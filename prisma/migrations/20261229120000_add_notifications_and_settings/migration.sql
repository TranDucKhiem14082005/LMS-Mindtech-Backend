-- CreateEnum
CREATE TYPE "notification_type" AS ENUM ('course_granted', 'lesson_opened', 'lesson_completed', 'content_added');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "settings" JSONB NOT NULL DEFAULT '{}';

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "type" "notification_type" NOT NULL,
    "course_id" UUID NOT NULL,
    "lesson_id" UUID,
    "actor_id" UUID,
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_notifications_user_id_created_at" ON "notifications"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_notifications_course_id" ON "notifications"("course_id");

-- CreateIndex
CREATE INDEX "idx_notifications_lesson_id" ON "notifications"("lesson_id");

-- CreateIndex
CREATE INDEX "idx_notifications_actor_id" ON "notifications"("actor_id");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "fk_notifications_users" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "fk_notifications_courses" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "fk_notifications_lessons" FOREIGN KEY ("lesson_id") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "fk_notifications_users_actor" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

