CREATE TABLE "task_decisions" (
 "task_id" TEXT NOT NULL PRIMARY KEY, "state" TEXT NOT NULL,
 "assignee" TEXT, "review_at" DATETIME, "reason" TEXT,
 "revision" INTEGER NOT NULL DEFAULT 1, "updated_at" DATETIME NOT NULL
);
