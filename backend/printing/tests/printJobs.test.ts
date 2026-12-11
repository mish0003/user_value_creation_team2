import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the real service with a fake one, so the test does not need the SQLite database.
// vi.hoisted makes the fake function exist before vi.mock runs.
const { getPrintJobs } = vi.hoisted(() => ({ getPrintJobs: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ printJobService: { getPrintJobs, getStatusLabels: async () => ({ ready_to_print: 'Ready to print', started: 'Started', machine_breakdown: 'Machine breakdown' }) } }));

import { app } from '../src/app.js';

// One fake print job, shaped like a row from the database
const fakePrintJob = {
  id: 2,
  printNumber: 'PRN-000002',
  orderNumber: 'ORD-2026-000102',
  lineNumber: 1,
  sku: 'SKU02LW',
  status: 'ready_to_print',
  shipmentId: null,
  expectedRepairAt: null,
  photoUrl: null,
  photoFileName: '5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg',
  reprintNumber: 0,
  updatedAt: new Date('2026-11-27T14:05:00Z'),
};

let server: Server;
let baseUrl: string;

// Start the app on a free port (0 = let the computer choose), so the test never clashes with port 3004
beforeAll(() => {
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  getPrintJobs.mockReset();
});

describe('GET /api/print-jobs', () => {
  it('returns the print jobs in the meta/data format from contracts.md', async () => {
    getPrintJobs.mockResolvedValue([fakePrintJob]);

    const response = await fetch(`${baseUrl}/api/print-jobs`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.source).toBe('printing');
    expect(body.meta.message_type).toBe('print_job_list');
    expect(body.meta.version).toBe(1);
    expect(body.data.print_jobs).toEqual([
      {
        print_job_id: 2,
        print_number: 'PRN-000002',
        order_number: 'ORD-2026-000102',
        line_number: 1,
        sku: 'SKU02LW',
        status: 'ready_to_print',
        status_label: 'Ready to print', // from the status table (#280)
        shipment_id: null,
        expected_repair_at: null,
        photo_file_name: '5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg', // US-PR-10
        has_photo: false,
        is_reprint: false,
        reprint_number: 0,
        updated_at: '2026-11-27T14:05:00.000Z',
      },
    ]);
  });

  it('marks a reprint for a return with is_reprint (US-PR-11)', async () => {
    getPrintJobs.mockResolvedValue([{ ...fakePrintJob, id: 30, printNumber: 'PRN-000030', reprintNumber: 1 }]);

    const body = await (await fetch(`${baseUrl}/api/print-jobs`)).json();

    expect(body.data.print_jobs[0].is_reprint).toBe(true);
    expect(body.data.print_jobs[0].reprint_number).toBe(1); // the page shows Reprint #1, #2, ... (#280)
  });

  it('says if the customer added a photo, so the queue can show it small (#280)', async () => {
    const withPhoto = { ...fakePrintJob, photoUrl: 'http://webshop:3001/api/uploads/5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg' };
    getPrintJobs.mockResolvedValue([withPhoto, fakePrintJob]);

    const body = await (await fetch(`${baseUrl}/api/print-jobs`)).json();

    expect(body.data.print_jobs[0].has_photo).toBe(true);
    expect(body.data.print_jobs[1].has_photo).toBe(false); // only text: the queue shows an Aa tile
  });

  it('shows the status code itself when the status table has no label for it (#280)', async () => {
    getPrintJobs.mockResolvedValue([{ ...fakePrintJob, status: 'printed' }]); // not in the fake labels

    const body = await (await fetch(`${baseUrl}/api/print-jobs`)).json();

    expect(body.data.print_jobs[0].status_label).toBe('printed');
  });

  it('passes the order_number filter to the service', async () => {
    getPrintJobs.mockResolvedValue([]);

    const response = await fetch(`${baseUrl}/api/print-jobs?order_number=ORD-2026-000102`);

    expect(response.status).toBe(200);
    expect(getPrintJobs).toHaveBeenCalledWith('ORD-2026-000102');
  });

  it('returns 400 VALIDATION_ERROR for a wrong order_number', async () => {
    const response = await fetch(`${baseUrl}/api/print-jobs?order_number=hello`);
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details[0].field).toBe('order_number');
    // The database must not be asked for a wrong order number
    expect(getPrintJobs).not.toHaveBeenCalled();
  });
});
