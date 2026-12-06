-- CreateTable
CREATE TABLE "photo_uploads" (
    "file_name" TEXT NOT NULL PRIMARY KEY,
    "user_id" INTEGER NOT NULL,
    "content_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "photo_uploads_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "photo_uploads_user_id_idx" ON "photo_uploads"("user_id");
