import { describe, expect, it, vi } from 'vitest';
import {
  formatPrintTime,
  loadPrintJobStatus,
  printJobPhotoUrl,
  printJobStatusLabel,
  printJobSummary,
  type PrintJobLine,
} from './printJobStatus';

const job = (line_number: number, status: string, expected_repair_at: string | null = null): PrintJobLine => ({
  print_job_id: line_number + 3, print_number: `PRN-00000${line_number + 3}`, line_number, status, expected_repair_at,
  updated_at: '2026-12-08T13:05:00.000Z',
});

const answer = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('print status of an order (US-PR-12)', () => {
  it('asks printing with the order number', async () => {
    const fetcher = answer(200, { data: { print_jobs: [job(1, 'started')] } });

    await loadPrintJobStatus('ORD-2026-000104', fetcher);

    expect(fetcher.mock.calls[0][0]).toMatch(/\/printing\/api\/print-jobs\?order_number=ORD-2026-000104$/);
  });

  it('returns every print job with its status and last status change, in line order', async () => {
    const fetcher = answer(200, { data: { print_jobs: [job(2, 'started'), job(1, 'printed')] } });

    const result = await loadPrintJobStatus('ORD-2026-000104', fetcher);

    expect(result).toEqual({ kind: 'found', jobs: [job(1, 'printed'), job(2, 'started')] });
  });

  it('says there are no print jobs when printing answers with an empty list', async () => {
    const result = await loadPrintJobStatus('ORD-2026-000999', answer(200, { data: { print_jobs: [] } }));

    expect(result).toEqual({ kind: 'none', message: 'Printing has no print jobs for ORD-2026-000999 yet.' });
  });

  it('is unavailable when printing cannot be reached or answers with an error', async () => {
    expect((await loadPrintJobStatus('ORD-2026-000104', vi.fn().mockRejectedValue(new Error('fetch failed')))).kind).toBe('unavailable');
    expect((await loadPrintJobStatus('ORD-2026-000104', answer(500, {}))).kind).toBe('unavailable');
    expect((await loadPrintJobStatus('ORD-2026-000104', answer(200, { data: {} }))).kind).toBe('unavailable');
  });

  it('shows the statuses in the words of the operator', () => {
    expect(printJobStatusLabel('waiting_for_blanks')).toBe('Waiting for blanks');
    expect(printJobStatusLabel('started')).toBe('Being printed');
    expect(printJobStatusLabel('machine_breakdown')).toBe('Machine breakdown');
  });

  it('sums up how far printing is', () => {
    expect(printJobSummary([job(1, 'printed'), job(2, 'printed')])).toBe('Every print job is printed.');
    expect(printJobSummary([job(1, 'printed'), job(2, 'started')])).toBe('1 of 2 print jobs printed.');
    expect(printJobSummary([job(1, 'printed'), job(2, 'machine_breakdown', '2026-12-08T15:00:00Z')]))
      .toBe('1 of 2 print jobs printed. 1 waiting for a machine repair.');
  });

  it('shows the last status change in Dutch time', () => {
    expect(formatPrintTime('2026-12-08T13:05:00.000Z')).toBe('8 Dec 2026, 14:05');
  });
});

describe('photo per print job (US-PR-10)', () => {
  it('links to the photo that printing used for the print job', () => {
    const withPhoto = { ...job(1, 'printed'), photo_file_name: '5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg' };

    expect(printJobPhotoUrl(withPhoto)).toMatch(/\/printing\/api\/print-jobs\/4\/photo$/);
  });

  it('has no link when the print job has no photo', () => {
    expect(printJobPhotoUrl({ ...job(1, 'printed'), photo_file_name: null })).toBeNull();
  });
});
