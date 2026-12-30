-- CreateTable
CREATE TABLE "site_sections" (
    "key" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_sections_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "site_images" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "object_key" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "site_images_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "site_sections" ADD CONSTRAINT "fk_site_sections_users" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
