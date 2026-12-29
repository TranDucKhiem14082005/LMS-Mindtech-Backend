-- AlterTable
ALTER TABLE "lesson_assets" ADD COLUMN "position" INTEGER;

-- Giữ đúng thứ tự đang hiển thị của các tệp đã có.
UPDATE "lesson_assets" a SET "position" = o.position
FROM (SELECT id, row_number() OVER (PARTITION BY lesson_id ORDER BY created_at, id) AS position FROM "lesson_assets") o
WHERE a.id = o.id;

ALTER TABLE "lesson_assets" ALTER COLUMN "position" SET NOT NULL;
