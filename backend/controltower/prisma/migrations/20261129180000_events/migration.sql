-- CreateTable
CREATE TABLE "events" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "message_id" TEXT NOT NULL,
    "message_type" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "order_numbers" TEXT NOT NULL DEFAULT '[]',
    "sent_at" DATETIME NOT NULL,
    "received_at" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "envelope" TEXT NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "events_message_id_key" ON "events"("message_id");

-- CreateIndex
CREATE INDEX "events_received_at_idx" ON "events"("received_at");
