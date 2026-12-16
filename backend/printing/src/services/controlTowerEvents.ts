import { outboxService, type OutboxDatabase, type OutboxRow } from './OutboxService.js';

// #288: the 4 events printing sends to the control tower (contracts.md, section 6).
// Each function only SAVES the event in the outbox. The caller passes its transaction, so the status change
// and its event are saved together, or not at all (review #289). After the commit the caller sends the event
// with outboxService.deliverNow(). If that fails, nothing is lost: the outbox sends it again until it works.

// "print_started": shown in the message feed of the control tower (US-PR-05)
export function savePrintStartedEvent(
  job: { id: number; orderNumber: string },
  database: OutboxDatabase,
): Promise<OutboxRow> {
  return outboxService.save('print_started', {
    order_number: job.orderNumber,
    print_job_id: job.id,
  }, database);
}

// "print_breakdown" (US-PR-07): the control tower marks every affected order with the exception print_breakdown.
// affected_print_job_ids is extra: the story asks for the print job ids too.
export function savePrintBreakdownEvent(
  jobs: { id: number; orderNumber: string }[],
  expectedRepairAt: Date,
  database: OutboxDatabase,
): Promise<OutboxRow> {
  // One order can have several affected jobs; the control tower needs each order number only once
  const affectedOrderNumbers = [...new Set(jobs.map((job) => job.orderNumber))];

  return outboxService.save('print_breakdown', {
    affected_order_numbers: affectedOrderNumbers,
    affected_print_job_ids: jobs.map((job) => job.id),
    expected_repair_at: expectedRepairAt.toISOString(),
  }, database);
}

// "print_repaired" (US-PR-08): the control tower closes the print_breakdown exception of every order in the list.
// affected_print_job_ids is extra, like in print_breakdown.
export function savePrintRepairedEvent(
  orderNumbers: string[],
  printJobIds: number[],
  database: OutboxDatabase,
): Promise<OutboxRow> {
  return outboxService.save('print_repaired', {
    affected_order_numbers: orderNumbers,
    affected_print_job_ids: printJobIds,
  }, database);
}

// "printed": sets the order to printed_ready (US-PR-09: once per order, when all its print jobs are printed)
export function savePrintedEvent(
  jobs: { id: number; orderNumber: string }[],
  database: OutboxDatabase,
): Promise<OutboxRow> {
  return outboxService.save('printed', {
    order_number: jobs[0].orderNumber,
    print_job_ids: jobs.map((job) => job.id),
  }, database);
}
