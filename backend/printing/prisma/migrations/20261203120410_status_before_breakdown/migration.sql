-- US-PR-07: remember the status a print job had before a machine breakdown,
-- so the repair (US-PR-08) can put it back. It is a foreign key to print_job_statuses, like status.

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_print_jobs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "print_number" TEXT NOT NULL,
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
    "status_before_breakdown" TEXT,
    "shipment_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "print_jobs_status_fkey" FOREIGN KEY ("status") REFERENCES "print_job_statuses" ("code") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "print_jobs_status_before_breakdown_fkey" FOREIGN KEY ("status_before_breakdown") REFERENCES "print_job_statuses" ("code") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_print_jobs" ("city", "country", "created_at", "expected_repair_at", "house_number", "id", "line_number", "order_number", "photo_url", "postal_code", "print_number", "product_type", "quantity", "recipient_name", "shipment_id", "size", "sku", "status", "street", "text", "updated_at") SELECT "city", "country", "created_at", "expected_repair_at", "house_number", "id", "line_number", "order_number", "photo_url", "postal_code", "print_number", "product_type", "quantity", "recipient_name", "shipment_id", "size", "sku", "status", "street", "text", "updated_at" FROM "print_jobs";
DROP TABLE "print_jobs";
ALTER TABLE "new_print_jobs" RENAME TO "print_jobs";
CREATE UNIQUE INDEX "print_jobs_print_number_key" ON "print_jobs"("print_number");
CREATE UNIQUE INDEX "print_jobs_order_number_line_number_key" ON "print_jobs"("order_number", "line_number");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
