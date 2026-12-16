-- CreateTable
CREATE TABLE "warehouse_returns" (
    "return_id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "reservation_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "condition" TEXT NOT NULL,
    "operator_id" TEXT,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "warehouse_returns_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservations" ("reservation_id") ON DELETE RESTRICT ON UPDATE CASCADE
);
