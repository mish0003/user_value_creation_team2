import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake partners, so the test needs no SQLite, no DHL and no control tower.
// vi.hoisted makes the fake functions exist before vi.mock runs.
const { findUnique, findMany, update, updateMany, bookShipment, savePrintedEvent, deliverNow } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  findMany: vi.fn(),
  update: vi.fn(),
  updateMany: vi.fn(),
  bookShipment: vi.fn(),
  savePrintedEvent: vi.fn(),
  deliverNow: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => {
  const printJob = { findUnique, findMany, update, updateMany };
  // $transaction runs the callback with the same fake printJob, like a real transaction would
  return { prisma: { printJob, $transaction: async (callback: (tx: unknown) => unknown) => callback({ printJob }) } };
});
vi.mock('../src/services/partnerClients.js', () => ({ bookShipment }));
// #288: the event is saved in the outbox (in the transaction) and sent after the commit
vi.mock('../src/services/controlTowerEvents.js', () => ({ savePrintedEvent }));
// true = the control tower has the event now
vi.mock('../src/services/OutboxService.js', () => ({ outboxService: { deliverNow } }));
const savedMessage = { id: 1, target: 'controltower', messageType: 'printed', payload: '{}' };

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
  savePrintedEvent.mockResolvedValue(savedMessage);
  deliverNow.mockResolvedValue(true); // the control tower answers, unless a test says otherwise
});

describe('markPrinted – order with one print job', () => {
  it('marks the job as printed, books DHL for the order and tells the control tower', async () => {
    findUnique.mockResolvedValue(startedJob);
    findMany.mockResolvedValue([{ ...startedJob, status: 'printed' }]);
    bookShipment.mockResolvedValue('SHP-000312');

    const result = await service.markPrinted(3);

    expect(update).toHaveBeenCalledWith({ where: { id: 3 }, data: { status: 'printed' } });
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: [3] } }, data: { shipmentId: 'SHP-000312' } });
    expect(savePrintedEvent).toHaveBeenCalledOnce();
    expect(deliverNow).toHaveBeenCalledWith(savedMessage); // sent after the commit (review #289)
    expect(result.jobsStillToPrint).toBe(0);
    expect(result.controlTowerNotified).toBe(true);
    expect(result.printJob.shipmentId).toBe('SHP-000312');
  });

  // BR1: only a job with status started can be marked as printed
  it('refuses a job that is not started yet with 409 INVALID_STATUS', async () => {
    findUnique.mockResolvedValue({ ...startedJob, status: 'ready_to_print' });

    await expect(service.markPrinted(3)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(update).not.toHaveBeenCalled();
    expect(bookShipment).not.toHaveBeenCalled();
  });

  it('returns 404 NOT_FOUND for a print job that does not exist', async () => {
    findUnique.mockResolvedValue(null);

    await expect(service.markPrinted(99)).rejects.toBeInstanceOf(AppError);
    await expect(service.markPrinted(99)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  // E2 + BR4: when DHL fails, the job stays printed and the control tower is NOT told
  it('keeps the job printed and sends no event when the DHL booking fails', async () => {
    findUnique.mockResolvedValue(startedJob);
    findMany.mockResolvedValue([{ ...startedJob, status: 'printed' }]);
    bookShipment.mockRejectedValue(new Error('400 Missing fields'));

    await expect(service.markPrinted(3)).rejects.toMatchObject({ status: 502, code: 'BOOKING_FAILED' });
    expect(update).toHaveBeenCalledWith({ where: { id: 3 }, data: { status: 'printed' } });
    expect(savePrintedEvent).not.toHaveBeenCalled();
  });

  // Review #289: the shipment number and the event are saved together. If the event cannot be saved,
  // the job keeps no shipment number, so the operator can click again (the E2 retry).
  it('gives an error when the printed event cannot be saved, and sends nothing', async () => {
    findUnique.mockResolvedValue(startedJob);
    findMany.mockResolvedValue([{ ...startedJob, status: 'printed' }]);
    bookShipment.mockResolvedValue('SHP-000312');
    savePrintedEvent.mockRejectedValue(new Error('outbox insert failed'));

    await expect(service.markPrinted(3)).rejects.toThrow('outbox insert failed');
    expect(deliverNow).not.toHaveBeenCalled(); // the real rollback is tested in outboxTransaction.integration.test.ts
  });

  // E2 retry: a printed order without shipment_id can be booked again
  it('retries the DHL booking for a printed job without shipment_id', async () => {
    const printedJob = { ...startedJob, status: 'printed' };
    findUnique.mockResolvedValue(printedJob);
    findMany.mockResolvedValue([printedJob]);
    bookShipment.mockResolvedValue('SHP-000313');

    const result = await service.markPrinted(3);

    // The status is already printed, so it is not saved again; only the shipment_id is saved
    expect(update).not.toHaveBeenCalled();
    expect(result.printJob.shipmentId).toBe('SHP-000313');
  });

  // E3: the control tower is down, but the booking is kept and the operator gets a warning
  it('keeps the booking and reports a warning when the control tower cannot be reached', async () => {
    findUnique.mockResolvedValue(startedJob);
    findMany.mockResolvedValue([{ ...startedJob, status: 'printed' }]);
    bookShipment.mockResolvedValue('SHP-000312');
    deliverNow.mockResolvedValue(false); // the outbox sends it again later

    const result = await service.markPrinted(3);

    expect(result.printJob.shipmentId).toBe('SHP-000312');
    expect(result.controlTowerNotified).toBe(false);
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

    expect(result.jobsStillToPrint).toBe(1);
    expect(bookShipment).not.toHaveBeenCalled();
    expect(savePrintedEvent).not.toHaveBeenCalled();
  });

  it('also waits while another job of the order has a machine breakdown', async () => {
    findUnique.mockResolvedValue(line1);
    findMany.mockResolvedValue([{ ...line1, status: 'printed' }, { ...line2, status: 'machine_breakdown' }]);

    const result = await service.markPrinted(4);

    expect(result.jobsStillToPrint).toBe(1);
    expect(bookShipment).not.toHaveBeenCalled();
  });

  it('books ONE shipment for the whole order when the last job is printed', async () => {
    const allPrinted = [{ ...line1, status: 'printed' }, { ...line2, status: 'printed' }];
    findUnique.mockResolvedValue(line2);
    findMany.mockResolvedValue(allPrinted);
    bookShipment.mockResolvedValue('SHP-000320');

    const result = await service.markPrinted(5);

    // One booking with both jobs, and both jobs get the same shipment number
    expect(bookShipment).toHaveBeenCalledOnce();
    expect(bookShipment).toHaveBeenCalledWith(allPrinted);
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: [4, 5] } }, data: { shipmentId: 'SHP-000320' } });
    // One printed event for the order, with both jobs
    expect(savePrintedEvent).toHaveBeenCalledWith(allPrinted, expect.anything());
    expect(result.jobsStillToPrint).toBe(0);
  });
});

// Review of #234 (Mikolay): two operators click "Printed" on the last two lines of one order at the same moment
describe('markPrinted – two clicks at the same time (review of #234)', () => {
  it('books the order only once, and both jobs share one shipment number', async () => {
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
    updateMany.mockImplementation(async ({ where, data }) => {
      rows.filter((row) => where.id.in.includes(row.id)).forEach((row) => Object.assign(row, data));
    });
    bookShipment.mockResolvedValueOnce('SHP-000401').mockResolvedValueOnce('SHP-000402');

    // Both clicks start before either one is finished
    const results = await Promise.all([service.markPrinted(4), service.markPrinted(5)]);

    expect(bookShipment).toHaveBeenCalledOnce();
    expect(rows.map((row) => row.shipmentId)).toEqual(['SHP-000401', 'SHP-000401']);
    // One click waited for the other line; the other booked the whole order
    expect(results.map((result) => result.jobsStillToPrint).sort()).toEqual([0, 1]);
  });
});
