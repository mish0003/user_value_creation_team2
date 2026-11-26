-- DropTable
PRAGMA foreign_keys=off;
DROP TABLE "cars";
PRAGMA foreign_keys=on;

-- CreateTable
CREATE TABLE "orders" (
    "order_number" TEXT NOT NULL PRIMARY KEY,
    "customer_type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'received_reserved',
    "open_exceptions" TEXT NOT NULL DEFAULT '[]',
    "promised_delivery_date" TEXT NOT NULL,
    "last_update_at" DATETIME NOT NULL,
    "responsible_partner" TEXT
);

