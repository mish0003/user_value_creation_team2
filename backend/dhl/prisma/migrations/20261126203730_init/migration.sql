-- CreateTable
CREATE TABLE "daily_capacity" (
    "capacity_date" TEXT NOT NULL PRIMARY KEY,
    "max_slots" INTEGER NOT NULL,
    "used_slots" INTEGER NOT NULL DEFAULT 0
);

-- CreateTable
CREATE TABLE "shipments" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shipment_id" TEXT NOT NULL,
    "order_number" TEXT NOT NULL,
    "leg" TEXT NOT NULL DEFAULT 'print_to_customer',
    "product_type" TEXT NOT NULL,
    "size" TEXT NOT NULL,
    "weight_kg" REAL NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'booked',
    "pickup_address" TEXT NOT NULL,
    "delivery_address" TEXT NOT NULL,
    "eta" DATETIME,
    "delivered_at" DATETIME,
    "capacity_date" TEXT,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "shipments_capacity_date_fkey" FOREIGN KEY ("capacity_date") REFERENCES "daily_capacity" ("capacity_date") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "shipment_logs" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shipment_id" INTEGER NOT NULL,
    "message_id" TEXT NOT NULL,
    "event_type" TEXT NOT NULL,
    "reason" TEXT,
    "next_attempt_date" TEXT,
    "resolved" BOOLEAN NOT NULL DEFAULT true,
    "created_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "shipment_logs_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "shipments_shipment_id_key" ON "shipments"("shipment_id");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_logs_message_id_key" ON "shipment_logs"("message_id");
