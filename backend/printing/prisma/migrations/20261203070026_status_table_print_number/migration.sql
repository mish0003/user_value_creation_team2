-- Printing ERD update (#222, #224):
-- 1. A table with the allowed print job statuses; print_jobs.status becomes a foreign key to it.
-- 2. print_number: printing's own number (PRN- + id with 6 digits), unique.

-- CreateTable
CREATE TABLE "print_job_statuses" (
    "code" TEXT NOT NULL PRIMARY KEY,
    "label" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL
);

-- The 5 allowed statuses (contracts.md, section 5.2). Filled here, so every database has them,
-- also in Docker and in the tests.
INSERT INTO "print_job_statuses" ("code", "label", "sort_order") VALUES
    ('waiting_for_blanks', 'Waiting for blanks', 1),
    ('ready_to_print', 'Ready to print', 2),
    ('started', 'Started', 3),
    ('printed', 'Printed / ready to ship', 4),
    ('machine_breakdown', 'Machine breakdown', 5);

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
    "shipment_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "print_jobs_status_fkey" FOREIGN KEY ("status") REFERENCES "print_job_statuses" ("code") ON DELETE RESTRICT ON UPDATE CASCADE
);
-- Existing print jobs get their print number from their id, e.g. id 4 -> PRN-000004
INSERT INTO "new_print_jobs" ("print_number", "city", "country", "created_at", "expected_repair_at", "house_number", "id", "line_number", "order_number", "photo_url", "postal_code", "product_type", "quantity", "recipient_name", "shipment_id", "size", "sku", "status", "street", "text", "updated_at") SELECT 'PRN-' || printf('%06d', "id"), "city", "country", "created_at", "expected_repair_at", "house_number", "id", "line_number", "order_number", "photo_url", "postal_code", "product_type", "quantity", "recipient_name", "shipment_id", "size", "sku", "status", "street", "text", "updated_at" FROM "print_jobs";
DROP TABLE "print_jobs";
ALTER TABLE "new_print_jobs" RENAME TO "print_jobs";
CREATE UNIQUE INDEX "print_jobs_print_number_key" ON "print_jobs"("print_number");
CREATE UNIQUE INDEX "print_jobs_order_number_line_number_key" ON "print_jobs"("order_number", "line_number");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
