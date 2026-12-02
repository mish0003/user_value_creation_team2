-- CreateTable
CREATE TABLE "replenishment_orders" (
    "replenishment_id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "po_number" TEXT NOT NULL,
    "trigger_type" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expected_delivery" TEXT
);

-- CreateTable
CREATE TABLE "replenishment_order_lines" (
    "line_id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "replenishment_id" INTEGER NOT NULL,
    "line_number" INTEGER NOT NULL,
    "stock_id" INTEGER NOT NULL,
    "requested_quantity" INTEGER NOT NULL,
    "received_quantity" INTEGER,
    CONSTRAINT "replenishment_order_lines_replenishment_id_fkey" FOREIGN KEY ("replenishment_id") REFERENCES "replenishment_orders" ("replenishment_id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "replenishment_order_lines_stock_id_fkey" FOREIGN KEY ("stock_id") REFERENCES "inventory" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_stock_movements" (
    "movement_id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "stock_id" INTEGER NOT NULL,
    "replenishment_id" INTEGER,
    "movement_type" TEXT NOT NULL,
    "quantity_change" INTEGER NOT NULL,
    "order_number" TEXT,
    "timestamp" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "operator_id" TEXT,
    CONSTRAINT "stock_movements_stock_id_fkey" FOREIGN KEY ("stock_id") REFERENCES "inventory" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "stock_movements_replenishment_id_fkey" FOREIGN KEY ("replenishment_id") REFERENCES "replenishment_orders" ("replenishment_id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_stock_movements" ("movement_id", "movement_type", "operator_id", "order_number", "quantity_change", "stock_id", "timestamp") SELECT "movement_id", "movement_type", "operator_id", "order_number", "quantity_change", "stock_id", "timestamp" FROM "stock_movements";
DROP TABLE "stock_movements";
ALTER TABLE "new_stock_movements" RENAME TO "stock_movements";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "replenishment_orders_po_number_key" ON "replenishment_orders"("po_number");

-- CreateIndex
CREATE UNIQUE INDEX "replenishment_order_lines_replenishment_id_line_number_key" ON "replenishment_order_lines"("replenishment_id", "line_number");
