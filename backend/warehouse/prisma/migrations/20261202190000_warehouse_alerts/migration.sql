-- CreateTable
CREATE TABLE "warehouse_alerts" (
    "alert_id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "stock_id" INTEGER,
    "alert_type" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "is_resolved" BOOLEAN NOT NULL DEFAULT false,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "warehouse_alerts_stock_id_fkey" FOREIGN KEY ("stock_id") REFERENCES "inventory" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
