-- Tài khoản tự đăng ký dùng được ngay, không còn trạng thái chờ duyệt.
UPDATE "users" SET "status" = 'active', "updated_at" = CURRENT_TIMESTAMP WHERE "status" = 'pending';

-- AlterEnum
CREATE TYPE "user_status_new" AS ENUM ('active', 'locked');
ALTER TABLE "users" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "users" ALTER COLUMN "status" TYPE "user_status_new" USING ("status"::text::"user_status_new");
ALTER TYPE "user_status" RENAME TO "user_status_old";
ALTER TYPE "user_status_new" RENAME TO "user_status";
DROP TYPE "user_status_old";
ALTER TABLE "users" ALTER COLUMN "status" SET DEFAULT 'active';
