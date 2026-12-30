-- CreateTable
CREATE TABLE "class_schedule_slots" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "class_id" UUID NOT NULL,
    "weekday" SMALLINT NOT NULL,
    "start_time" VARCHAR(5) NOT NULL,
    "end_time" VARCHAR(5) NOT NULL,
    "from_date" DATE,
    "to_date" DATE,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "class_schedule_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "class_session_changes" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "class_id" UUID NOT NULL,
    "original_date" DATE,
    "original_start_time" VARCHAR(5),
    "is_cancelled" BOOLEAN NOT NULL DEFAULT false,
    "date" DATE NOT NULL,
    "start_time" VARCHAR(5) NOT NULL,
    "end_time" VARCHAR(5) NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "class_session_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_class_schedule_slots_class_id" ON "class_schedule_slots"("class_id");

-- CreateIndex
CREATE INDEX "idx_class_session_changes_class_id_date" ON "class_session_changes"("class_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "uniq_class_session_changes_original" ON "class_session_changes"("class_id", "original_date", "original_start_time");

-- AddForeignKey
ALTER TABLE "class_schedule_slots" ADD CONSTRAINT "fk_class_schedule_slots_classes" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_session_changes" ADD CONSTRAINT "fk_class_session_changes_classes" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "class_schedule_slots" ADD CONSTRAINT "chk_class_schedule_slots" CHECK (
  "weekday" BETWEEN 1 AND 7 AND "end_time" > "start_time" AND "to_date" >= "from_date");
ALTER TABLE "class_session_changes" ADD CONSTRAINT "chk_class_session_changes" CHECK (
  "end_time" > "start_time" AND ("original_date" IS NULL) = ("original_start_time" IS NULL));
