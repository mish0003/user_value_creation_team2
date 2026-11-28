-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "po_number" TEXT NOT NULL,
    "planned_dispatch_date" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'received',
    "received_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "purchase_order_lines" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "purchase_order_id" INTEGER NOT NULL,
    "line_number" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "purchase_order_lines_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "shipments" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "asn_number" TEXT NOT NULL,
    "purchase_order_id" INTEGER NOT NULL,
    "eta" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'in_transit',
    "customs_location" TEXT,
    "customs_release_date" TEXT,
    "dispatched_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "po_dispatched_message_id" TEXT NOT NULL,
    "po_dispatched_sent_at" DATETIME,
    "updated_at" DATETIME NOT NULL,
    CONSTRAINT "shipments_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "shipment_lines" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shipment_id" INTEGER NOT NULL,
    "purchase_order_line_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    CONSTRAINT "shipment_lines_shipment_id_fkey" FOREIGN KEY ("shipment_id") REFERENCES "shipments" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "shipment_lines_purchase_order_line_id_fkey" FOREIGN KEY ("purchase_order_line_id") REFERENCES "purchase_order_lines" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "processed_messages" (
    "message_id" TEXT NOT NULL PRIMARY KEY,
    "message_type" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "processed_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "settings" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "lead_time_days" INTEGER NOT NULL DEFAULT 21,
    "updated_at" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_po_number_key" ON "purchase_orders"("po_number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_lines_purchase_order_id_line_number_key" ON "purchase_order_lines"("purchase_order_id", "line_number");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_asn_number_key" ON "shipments"("asn_number");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_po_dispatched_message_id_key" ON "shipments"("po_dispatched_message_id");

-- CreateIndex
CREATE UNIQUE INDEX "shipment_lines_shipment_id_purchase_order_line_id_key" ON "shipment_lines"("shipment_id", "purchase_order_line_id");
