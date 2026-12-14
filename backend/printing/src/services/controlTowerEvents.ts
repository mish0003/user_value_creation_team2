import { outboxService } from './OutboxService.js';

// #288: the 4 events printing sends to the control tower (contracts.md, section 6).
// Each event is saved in the outbox first and then sent. Each function returns true when the control tower
// has the event now. When it is false, nothing is lost: the outbox sends the event again until it works.

// Saves the event in the outbox, then tries to send it once right away
async function saveAndSend(messageType: string, data: object): Promise<boolean> {
  const message = await outboxService.save(messageType, data);
  const [delivered] = await outboxService.deliver([message]);
  return delivered === true;
}

// "print_started": shown in the message feed of the control tower (US-PR-05)
export function sendPrintStartedEvent(job: { id: number; orderNumber: string }): Promise<boolean> {
  return saveAndSend('print_started', {
    order_number: job.orderNumber,
    print_job_id: job.id,
  });
}

// "print_breakdown" (US-PR-07): the control tower marks every affected order with the exception print_breakdown.
// affected_print_job_ids is extra: the story asks for the print job ids too.
export function sendPrintBreakdownEvent(
  jobs: { id: number; orderNumber: string }[],
  expectedRepairAt: Date,
): Promise<boolean> {
  // One order can have several affected jobs; the control tower needs each order number only once
  const affectedOrderNumbers = [...new Set(jobs.map((job) => job.orderNumber))];

  return saveAndSend('print_breakdown', {
    affected_order_numbers: affectedOrderNumbers,
    affected_print_job_ids: jobs.map((job) => job.id),
    expected_repair_at: expectedRepairAt.toISOString(),
  });
}

// "print_repaired" (US-PR-08): the control tower closes the print_breakdown exception of every order in the list.
// affected_print_job_ids is extra, like in print_breakdown.
export function sendPrintRepairedEvent(orderNumbers: string[], printJobIds: number[]): Promise<boolean> {
  return saveAndSend('print_repaired', {
    affected_order_numbers: orderNumbers,
    affected_print_job_ids: printJobIds,
  });
}

// "printed": sets the order to printed_ready (US-PR-09: once per order, when all its print jobs are printed)
export function sendPrintedEvent(jobs: { id: number; orderNumber: string }[]): Promise<boolean> {
  return saveAndSend('printed', {
    order_number: jobs[0].orderNumber,
    print_job_ids: jobs.map((job) => job.id),
  });
}
