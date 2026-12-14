CREATE TABLE "capacity_plans" (
  "partner" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "planned_orders" INTEGER NOT NULL CHECK ("planned_orders" >= 0),
  "updated_by" TEXT NOT NULL,
  "updated_at" DATETIME NOT NULL,
  PRIMARY KEY ("partner", "date")
);
