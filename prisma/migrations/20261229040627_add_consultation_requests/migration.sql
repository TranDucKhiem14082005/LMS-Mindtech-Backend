-- CreateEnum
CREATE TYPE "consultation_status" AS ENUM ('new', 'contacted', 'closed');

-- CreateTable
CREATE TABLE "consultation_requests" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "parent_name" TEXT NOT NULL,
    "student_name" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "message" TEXT NOT NULL DEFAULT '',
    "course_id" UUID,
    "status" "consultation_status" NOT NULL DEFAULT 'new',
    "note" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "consultation_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_consultation_requests_status_created_at" ON "consultation_requests"("status", "created_at");

-- CreateIndex
CREATE INDEX "idx_consultation_requests_course_id" ON "consultation_requests"("course_id");

-- AddForeignKey
ALTER TABLE "consultation_requests" ADD CONSTRAINT "fk_consultation_requests_courses" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
