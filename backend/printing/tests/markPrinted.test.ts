import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake outbox, so the test needs no SQLite, no DHL and no control tower.
// vi.hoisted makes the fake functions exist before vi.mock runs.
const { findUnique, findMany, update, bookingData, save, deliverBookingNow } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findMany: vi.fn(),
  update: vi.fn(),
  bookingData: vi.fn(),
  save: vi.fn(),
  deliverBookingNow: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => {
  const printJob = { findUnique, findMany, update };
  // $transaction runs the callback with the same fake printJob, like a real transaction would
  return { prisma: { printJob, $transaction: async (callback: (tx: unknown) => unknown) => callback({ printJob }) } };
});
vi.mock('../src/services/partnerClients.js', () => ({ bookingData }));
// S3-19: the DHL booking is saved in the outbox (in the transaction) and sent right after the commit.
// The outbox itself (DHL down, retry, no double booking, "printed" only after the booking) is tested in outbox.test.ts.
vi.mock('../src/services/OutboxService.js', () => ({ outboxService: { save, deliverBookingNow } }));
const savedBooking = { id: 1, target: 'dhl', messageType: 'create_booking', payload: '{}' };
const theBookingData = { order_number: 'ORD-2026-000102' };

import { PrintJobService } from '../src/services/PrintJobService.js';
import { AppError } from '../src/lib/errors.js';

const service = new PrintJobService();

// An order with one line: the job is being printed right now
const startedJob = {
  id: 3,
  orderNumber: 'ORD-2026-000102',
  lineNumber: 1,
  productType: 'Mug',
  size: 'L',
  quantity: 1,
  status: 'started',
  shipmentId: null,
};

beforeEach(() => {
  vi.resetAllMocks();
  // update() returns the job with the new values, like Prisma does
  update.mockImplementation(async ({ data }) => ({ ...startedJob, ...data }));
  bookingData.mockReturnValue(theBookingData);
  save.mockResolvedValue(savedBooking);
  // DHL books and the control tower answers, unless a test says otherwise
  deliverBookingNow.mockResolvedValue({ shipmentId: 'SHP-000312', controlTowerNotified: true });
});

describe('markPrinted – order with one print job', () => {
  it('marks the job as printed, saves the DHL booking in the outbox and sends it right away', async () => {
    findUnique.mockResolvedValue(startedJob);
    findMany.mockResolvedValue([{ ...startedJob, status: 'printed' }]);

    const result = await service.markPrinted(3);

    expect(update).toHaveBeenCalledWith({ where: { id: 3 }, data: { status: 'printed' } });
    // Saved in the same transaction as "printed", for the target DHL
    expect(save).toHaveBeenCalledWith('create_booking', theBookingData, expect.anything(), 'dhl');
    expect(deliverBookingNow).toHaveBeenCalledWith(savedBooking); // sent after the commit
    expect(result).toMatchObject({ jobsStillToPrint: 0, dhlBooked: true, controlTowerNotified: true });
    expect(result.printJob.shipmentId).toBe('SHP-000312');
  });

  // BR1: only a job with status started can be marked as printed
  it('refuses a job that is not started yet with 409 INVALID_STATUS', async () => {
    findUnique.mockResolvedValue({ ...startedJob, status: 'ready_to_print' });

    await expect(service.markPrinted(3)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(update).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  // S3-19: there is no "Retry DHL booking" click any more; the outbox retries by itself
  it('refuses a second click on a printed job without shipment, because the outbox books it automatically', async () => {
    findUnique.mockResolvedValue({ ...startedJob, status: 'printed' });

    await expect(service.markPrinted(3)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(save).not.toHaveBeenCalled();
  });

  it('returns 404 NOT_FOUND for a print job that does not exist', async () => {
    findUnique.mockResolvedValue(null);

    await expect(service.markPrinted(99)).rejects.toBeInstanceOf(AppError);
    await expect(service.markPrinted(99)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  // E2 (S3-19): DHL is down. The job stays printed, no error for the operator; the outbox books it later.
  it('keeps the job printed and gives no error when DHL is not reachable', async () => {
    findUnique.mockResolvedValue(startedJob);
    findMany.mockResolvedValue([{ ...startedJob, status: 'printed' }]);
    deliverBookingNow.mockResolvedValue({ shipmentId: null, controlTowerNotified: false });

    const result = await service.markPrinted(3);

    expect(result.printJob).toMatchObject({ status: 'printed', shipmentId: null });
    expect(result).toMatchObject({ jobsStillToPrint: 0, dhlBooked: false, controlTowerNotified: false });
  });

  // "printed" and the booking are saved together: if the booking cannot be saved, nothing is sent
  it('gives an error when the booking cannot be saved, and sends nothing', async () => {
    findUnique.mockResolvedValue(startedJob);
    findMany.mockResolvedValue([{ ...startedJob, status: 'printed' }]);
    save.mockRejectedValue(new Error('outbox insert failed'));

    await expect(service.markPrinted(3)).rejects.toThrow('outbox insert failed');
    expect(deliverBookingNow).not.toHaveBeenCalled(); // the real rollback is tested in outboxTransaction.integration.test.ts
  });

  // E3: the control tower is down, but the booking is kept and the operator gets a warning
  it('keeps the booking and reports that the control tower was not told yet', async () => {
    findUnique.mockResolvedValue(startedJob);
    findMany.mockResolvedValue([{ ...startedJob, status: 'printed' }]);
    deliverBookingNow.mockResolvedValue({ shipmentId: 'SHP-000312', controlTowerNotified: false });

    const result = await service.markPrinted(3);

    expect(result.printJob.shipmentId).toBe('SHP-000312');
    expect(result).toMatchObject({ dhlBooked: true, controlTowerNotified: false });
  });
});

// US-PR-09: one package per order, booked when the LAST print job of the order is printed
describe('markPrinted – order with several print jobs (US-PR-09)', () => {
  const line1 = { ...startedJob, id: 4, lineNumber: 1 };
  const line2 = { ...startedJob, id: 5, lineNumber: 2, productType: 'T-shirt', size: 'M' };

  it('waits and books nothing while another job of the order is not printed yet', async () => {
    findUnique.mockResolvedValue(line1);
    findMany.mockResolvedValue([{ ...line1, status: 'printed' }, line2]); // line 2 is still started

    const result = await service.markPrinted(4);

    expect(result).toMatchObject({ jobsStillToPrint: 1, dhlBooked: false });
    expect(save).not.toHaveBeenCalled();
    expect(deliverBookingNow).not.toHaveBeenCalled();
  });

  it('also waits while another job of the order has a machine breakdown', async () => {
    findUnique.mockResolvedValue(line1);
    findMany.mockResolvedValue([{ ...line1, status: 'printed' }, { ...line2, status: 'machine_breakdown' }]);

    const result = await service.markPrinted(4);

    expect(result.jobsStillToPrint).toBe(1);
    expect(save).not.toHaveBeenCalled();
  });

  it('books ONE shipment for the whole order when the last job is printed', async () => {
    const allPrinted = [{ ...line1, status: 'printed' }, { ...line2, status: 'printed' }];
    findUnique.mockResolvedValue(line2);
    findMany.mockResolvedValue(allPrinted);

    const result = await service.markPrinted(5);

    // One booking with both jobs in it
    expect(bookingData).toHaveBeenCalledWith(allPrinted);
    expect(save).toHaveBeenCalledOnce();
    expect(deliverBookingNow).toHaveBeenCalledOnce();
    expect(result.jobsStillToPrint).toBe(0);
  });
});

// Review of #234 (Mikolay): two operators click "Printed" on the last two lines of one order at the same moment
describe('markPrinted – two clicks at the same time (review of #234)', () => {
  it('saves the booking for the order only once', async () => {
    // A small fake database that remembers changes, so both clicks see each other's work
    const rows = [
      { ...startedJob, id: 4, lineNumber: 1 },
      { ...startedJob, id: 5, lineNumber: 2 },
    ];
    findUnique.mockImplementation(async ({ where }) => ({ ...rows.find((row) => row.id === where.id)! }));
    update.mockImplementation(async ({ where, data }) => {
      const row = rows.find((r) => r.id === where.id)!;
      Object.assign(row, data);
      return { ...row };
    });
    findMany.mockImplementation(async () => rows.map((row) => ({ ...row })));

    // Both clicks start before either one is finished
    const results = await Promise.all([service.markPrinted(4), service.markPrinted(5)]);

    expect(save).toHaveBeenCalledOnce();
    expect(deliverBookingNow).toHaveBeenCalledOnce();
    // One click waited for the other line; the other booked the whole order
    expect(results.map((result) => result.jobsStillToPrint).sort()).toEqual([0, 1]);
  });
});
