// The print job statuses from contracts.md (section 5.2), in their normal order.
// machine_breakdown can happen to any job that is not printed yet; after the repair the job goes back
// to the status it had before (US-PR-08).
export const PRINT_JOB_STATUSES = [
  'waiting_for_blanks',
  'ready_to_print',
  'started',
  'printed',
  'machine_breakdown',
] as const;

export type PrintJobStatus = (typeof PRINT_JOB_STATUSES)[number];

// US-PR-07: a broken machine delays every job that is not printed yet (Zana's choice, option A)
export const STATUSES_A_BREAKDOWN_CAN_AFFECT: readonly string[] = ['waiting_for_blanks', 'ready_to_print', 'started'];

// One print job as other services see it in GET /api/print-jobs (contracts.md, section 5.2)
export interface PrintJobSummary {
  print_job_id: number;
  print_number: string; // printing's own number, e.g. PRN-000004
  order_number: string;
  line_number: number;
  sku: string; // shown in the print queue (US-PR-03)
  status: string;
  status_label: string; // readable name from print_job_statuses, e.g. Ready to print (#280)
  shipment_id: string | null; // from the DHL booking; null until the booking succeeded
  expected_repair_at: string | null; // only during a machine breakdown (US-PR-07)
  photo_file_name: string | null; // which photo file was used, null without a photo (US-PR-10)
  has_photo: boolean; // true when the customer added a photo (#280: small photo in the queue)
  is_reprint: boolean; // a reprint for a return, shown on top of the queue (US-PR-11)
  reprint_number: number; // 0 = normal job, 1, 2, ... = reprints (#280)
  updated_at: string; // ISO 8601 timestamp in UTC
}
