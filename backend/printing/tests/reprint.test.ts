import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database, so the test needs no SQLite
const { findUnique, findFirst, findMany, create, update } = vi.hoisted(() => ({
  findMany: vi.fn(),
  findUnique: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => {
  const printJob = { findUnique, findFirst, findMany, create, update };
  // $transaction runs the callback with the same fake printJob, like a real transaction would
  return { prisma: { printJob, $transaction: async (callback: (tx: unknown) => unknown) => callback({ printJob }) } };
});
vi.mock('../src/services/partnerClients.js', () => ({}));

import { PrintJobService } from '../src/services/PrintJobService.js';

const service = new PrintJobService();

// The original print job of the order line, already printed and shipped
const original = {
  id: 7,
  printNumber: 'PRN-000007',
  orderNumber: 'ORD-2026-000200',
  lineNumber: 1,
  sku: 'SKU02LW',
  productType: 'Mug',
  size: 'L',
  quantity: 1,
  photoUrl: 'http://webshop:3001/api/uploads/5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg',
  photoFileName: '5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg', // US-PR-10
  text: 'Happy birthday Mia!',
  recipientName: 'Fiona de Vries',
  street: 'Edisonweg',
  houseNumber: '4',
  postalCode: '4382 NW',
  city: 'Vlissingen',
  country: 'NL',
  status: 'printed',
  shipmentId: 'SHP-000312',
  reprintNumber: 0,
};

beforeEach(() => {
  vi.resetAllMocks();
  create.mockImplementation(async ({ data }) => ({ id: 30, ...data }));
  update.mockImplementation(async ({ data }) => ({ id: 30, ...original, reprintNumber: 1, status: 'ready_to_print', ...data }));
});

describe('createReprint (US-PR-11)', () => {
  it('copies the original job into a new reprint job that is ready to print', async () => {
    findUnique.mockResolvedValue(original);
    findFirst.mockResolvedValue(original); // no reprint yet

    const reprint = await service.createReprint('ORD-2026-000200', 1);

    const { data } = create.mock.calls[0][0];
    // Same product, photo, text and address
    expect(data).toMatchObject({
      orderNumber: 'ORD-2026-000200',
      lineNumber: 1,
      sku: 'SKU02LW',
      photoUrl: original.photoUrl,
      text: 'Happy birthday Mia!',
      recipientName: 'Fiona de Vries',
      reprintNumber: 1,
      status: 'ready_to_print',
    });
    // The old shipment is not copied: the reprint gets its own DHL package
    expect(data.shipmentId).toBeUndefined();
    expect(reprint.printNumber).toBe('PRN-000030');
  });

  it('keeps both the photo URL and the photo file name of the original (review #263)', async () => {
    findUnique.mockResolvedValue(original);
    findFirst.mockResolvedValue(original);

    await service.createReprint('ORD-2026-000200', 1);

    const { data } = create.mock.calls[0][0];
    expect(data.photoUrl).toBe(original.photoUrl);
    expect(data.photoFileName).toBe('5bbb8629-1c2d-4e5f-8a9b-0c1d2e3f4a5b.jpg');
  });

  it('gives a second reprint of the same line the next reprint number', async () => {
    findUnique.mockResolvedValue(original);
    findFirst.mockResolvedValue({ ...original, id: 30, reprintNumber: 1 });

    await service.createReprint('ORD-2026-000200', 1);

    expect(create.mock.calls[0][0].data.reprintNumber).toBe(2);
  });

  it('answers 404 NOT_FOUND when the order line has no print job', async () => {
    findUnique.mockResolvedValue(null);

    await expect(service.createReprint('ORD-2026-000999', 1)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(create).not.toHaveBeenCalled();
  });

  it('answers 409 INVALID_STATUS when the original is not printed yet', async () => {
    findUnique.mockResolvedValue({ ...original, status: 'started', shipmentId: null });

    await expect(service.createReprint('ORD-2026-000200', 1)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('the print queue with reprints (US-PR-11)', () => {
  it('lists reprints above normal print jobs, oldest first inside each group', async () => {
    // The database gives the jobs oldest first
    findMany.mockResolvedValue([
      { id: 1, reprintNumber: 0 },
      { id: 2, reprintNumber: 0 },
      { id: 3, reprintNumber: 1 },
      { id: 4, reprintNumber: 0 },
      { id: 5, reprintNumber: 1 },
    ]);

    const jobs = await service.getPrintJobs();

    expect(jobs.map((job) => job.id)).toEqual([3, 5, 1, 2, 4]);
  });
});
