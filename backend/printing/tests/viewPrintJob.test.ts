import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// US-PR-04: open a print job and view the photo and text.
// Replace the real service with a fake one, so the test does not need the database or the web shop.
const { getPrintJob, getPhoto } = vi.hoisted(() => ({ getPrintJob: vi.fn(), getPhoto: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ printJobService: { getPrintJob, getPhoto, getStatusLabels: async () => ({ ready_to_print: 'Ready to print', started: 'Started', machine_breakdown: 'Machine breakdown' }) } }));

import { app } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';

// A text with a line break and double spaces: it must come back exactly like this
const customerText = 'Happy birthday Mia!\n  Love, Grandma';

const fakePrintJob = {
  id: 1,
  printNumber: 'PRN-000001',
  orderNumber: 'ORD-2026-000101',
  lineNumber: 1,
  sku: 'SKU02LW',
  productType: 'Mug',
  size: 'L',
  quantity: 2,
  photoUrl: 'http://webshop:3001/api/uploads/ORD-2026-000101-1.jpg',
  text: customerText,
  status: 'ready_to_print',
  shipmentId: null,
  expectedRepairAt: null,
  updatedAt: new Date('2026-12-04T08:00:00Z'),
};

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  vi.resetAllMocks();
});

describe('GET /api/print-jobs/{id}', () => {
  it('returns the print job with the text exactly as the customer entered it', async () => {
    getPrintJob.mockResolvedValue(fakePrintJob);

    const response = await fetch(`${baseUrl}/api/print-jobs/1`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.message_type).toBe('print_job_detail');
    expect(body.data.print_job).toMatchObject({
      print_job_id: 1,
      print_number: 'PRN-000001',
      product_type: 'Mug',
      size: 'L',
      quantity: 2,
      text: customerText,
      has_photo: true,
    });
  });

  it('does not show the web shop address of the photo, only whether there is one', async () => {
    getPrintJob.mockResolvedValue({ ...fakePrintJob, photoUrl: null });

    const body = await (await fetch(`${baseUrl}/api/print-jobs/1`)).json();

    expect(body.data.print_job.has_photo).toBe(false);
    expect(body.data.print_job).not.toHaveProperty('photo_url');
  });

  it('returns 404 NOT_FOUND for a print job that does not exist', async () => {
    getPrintJob.mockRejectedValue(new AppError(404, 'NOT_FOUND', 'Print job 99 does not exist'));

    const response = await fetch(`${baseUrl}/api/print-jobs/99`);

    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('NOT_FOUND');
  });

  it('returns 400 for an id that is not a number', async () => {
    const response = await fetch(`${baseUrl}/api/print-jobs/abc`);

    expect(response.status).toBe(400);
    expect(getPrintJob).not.toHaveBeenCalled();
  });
});

describe('GET /api/print-jobs/{id}/photo', () => {
  it('returns the photo itself, so the page can show and download it', async () => {
    getPhoto.mockResolvedValue({ contentType: 'image/jpeg', bytes: Buffer.from([1, 2, 3]) });

    const response = await fetch(`${baseUrl}/api/print-jobs/1/photo`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([1, 2, 3]);
  });

  it('returns a clear error when the photo is not available', async () => {
    getPhoto.mockRejectedValue(new AppError(502, 'PHOTO_NOT_AVAILABLE', 'The photo is not available: the web shop answered 404'));

    const response = await fetch(`${baseUrl}/api/print-jobs/1/photo`);

    expect(response.status).toBe(502);
    expect((await response.json()).error.code).toBe('PHOTO_NOT_AVAILABLE');
  });
});
