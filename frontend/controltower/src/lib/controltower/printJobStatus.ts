import { GATEWAY_URL } from '#lib/api.js';

// US-PR-12: one print job of the order as printing returns it (GET /printing/api/print-jobs?order_number=..., contracts.md 5.2)
export interface PrintJobLine {
  print_job_id: number;
  print_number: string; // printing's own number, e.g. PRN-000004
  line_number: number;
  status: string; // waiting_for_blanks, ready_to_print, started, printed or machine_breakdown
  expected_repair_at: string | null; // only during a machine breakdown
  photo_file_name?: string | null; // US-PR-10: which photo file was used; null without a photo
  updated_at: string; // the time of the last status change
}

// What the request found: the print jobs, none at all, or no answer from printing
export type PrintJobStatusResult =
  | { kind: 'found'; jobs: PrintJobLine[] }
  | { kind: 'none'; message: string }
  | { kind: 'unavailable'; message: string };

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

function isPrintJobLine(value: unknown): value is PrintJobLine {
  if (!value || typeof value !== 'object') return false;
  const job = value as Record<string, unknown>;
  return typeof job.print_job_id === 'number'
    && typeof job.print_number === 'string'
    && typeof job.line_number === 'number'
    && typeof job.status === 'string'
    && typeof job.updated_at === 'string';
}

// The status in the words of the control tower operator
export function printJobStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    waiting_for_blanks: 'Waiting for blanks',
    ready_to_print: 'Ready to print',
    started: 'Being printed',
    printed: 'Printed',
    machine_breakdown: 'Machine breakdown',
  };
  return labels[status] ?? status;
}

// US-PR-10: the link to the photo that printing used for this print job, or null when there is no photo.
// It goes through printing, so the operator sees exactly the file the print shop printed.
export function printJobPhotoUrl(job: PrintJobLine): string | null {
  if (!job.photo_file_name) return null;
  return `${GATEWAY_URL}/printing/api/print-jobs/${job.print_job_id}/photo`;
}

// A time in Dutch time, like the breakdown alert: "8 Dec 2026, 14:05"
export function formatPrintTime(isoText: string): string {
  return new Date(isoText).toLocaleString('en-GB', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// One sentence over all print jobs, e.g. "1 of 2 print jobs printed."
export function printJobSummary(jobs: PrintJobLine[]): string {
  const printed = jobs.filter((job) => job.status === 'printed').length;
  const broken = jobs.filter((job) => job.status === 'machine_breakdown').length;
  if (printed === jobs.length) return 'Every print job is printed.';
  const brokenText = broken > 0 ? ` ${broken} waiting for a machine repair.` : '';
  return `${printed} of ${jobs.length} print jobs printed.${brokenText}`;
}

// The request with the order number (US-PR-12). fetch instead of api(), so the operator always gets an answer:
// the print jobs, "no print jobs", or "printing could not be reached".
export async function loadPrintJobStatus(orderNumber: string, fetcher: Fetcher = fetch): Promise<PrintJobStatusResult> {
  try {
    const response = await fetcher(
      `${GATEWAY_URL}/printing/api/print-jobs?order_number=${encodeURIComponent(orderNumber)}`,
      { signal: AbortSignal.timeout(5000) },
    );
    if (!response.ok) throw new Error(`${response.status}`);

    const body = (await response.json()) as { data?: { print_jobs?: unknown } } | null;
    const jobs = body?.data?.print_jobs;
    if (!Array.isArray(jobs) || !jobs.every(isPrintJobLine)) throw new Error('invalid answer');
    // Printing answers with an empty list when it has no print jobs for this order (yet)
    if (jobs.length === 0) {
      return { kind: 'none', message: `Printing has no print jobs for ${orderNumber} yet.` };
    }
    return { kind: 'found', jobs: [...jobs].sort((a, b) => a.line_number - b.line_number) };
  } catch {
    return { kind: 'unavailable', message: 'Printing could not be reached. Please try again.' };
  }
}
