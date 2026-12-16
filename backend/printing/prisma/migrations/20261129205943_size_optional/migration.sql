-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_print_jobs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "order_number" TEXT NOT NULL,
    "line_number" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "product_type" TEXT NOT NULL,
    "size" TEXT,
    "quantity" INTEGER NOT NULL,
    "photo_url" TEXT,
    "text" TEXT,
    "recipient_name" TEXT NOT NULL,
    "street" TEXT NOT NULL,
    "house_number" TEXT NOT NULL,
    "postal_code" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'waiting_for_blanks',
    "expected_repair_at" DATETIME,
    "shipment_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);
INSERT INTO "new_print_jobs" ("city", "country", "created_at", "expected_repair_at", "house_number", "id", "line_number", "order_number", "photo_url", "postal_code", "product_type", "quantity", "recipient_name", "shipment_id", "size", "sku", "status", "street", "text", "updated_at") SELECT "city", "country", "created_at", "expected_repair_at", "house_number", "id", "line_number", "order_number", "photo_url", "postal_code", "product_type", "quantity", "recipient_name", "shipment_id", "size", "sku", "status", "street", "text", "updated_at" FROM "print_jobs";
DROP TABLE "print_jobs";
ALTER TABLE "new_print_jobs" RENAME TO "print_jobs";
CREATE UNIQUE INDEX "print_jobs_order_number_line_number_key" ON "print_jobs"("order_number", "line_number");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
