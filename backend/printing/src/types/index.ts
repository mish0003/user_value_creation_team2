// The print job statuses from contracts.md (section 5.2), in their normal order.
// machine_breakdown can happen at any time; after repair the job goes back to ready_to_print.
export const PRINT_JOB_STATUSES = [
  'waiting_for_blanks',
  'ready_to_print',
  'started',
  'printed',
  'machine_breakdown',
] as const;

export type PrintJobStatus = (typeof PRINT_JOB_STATUSES)[number];

// One print job as other services see it in GET /api/print-jobs (contracts.md, section 5.2)
export interface PrintJobSummary {
  print_job_id: number;
  print_number: string; // printing's own number, e.g. PRN-000004
  order_number: string;
  line_number: number;
  sku: string; // shown in the print queue (US-PR-03)
  status: string;
  shipment_id: string | null; // from the DHL booking; null until the booking succeeded
  updated_at: string; // ISO 8601 timestamp in UTC
}
