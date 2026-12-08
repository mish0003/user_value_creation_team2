-- US-PR-11: a reprint for a return is a new print job for the same order line.
-- reprint_number 0 = the normal print job; 1, 2, ... = reprints. Existing jobs become 0.
ALTER TABLE "print_jobs" ADD COLUMN "reprint_number" INTEGER NOT NULL DEFAULT 0;

-- The old rule allowed only one print job per order line, so a reprint would be refused.
-- The new rule: one print job per order line per reprint number.
DROP INDEX "print_jobs_order_number_line_number_key";
CREATE UNIQUE INDEX "print_jobs_order_number_line_number_reprint_number_key" ON "print_jobs"("order_number", "line_number", "reprint_number");
