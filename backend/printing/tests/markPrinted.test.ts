import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake partners, so the test needs no SQLite, no DHL and no control tower.
// vi.hoisted makes the fake functions exist before vi.mock runs.
const { findUnique, update, bookShipment, sendPrintedEvent } = vi.hoisted(() => ({
  findUnique: vi.fn(),
  update: vi.fn(),
  bookShipment: vi.fn(),
  sendPrintedEvent: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: { printJob: { findUnique, update } } }));
vi.mock('../src/services/partnerClients.js', () => ({ bookShipment, sendPrintedEvent }));

import { PrintJobService } from '../src/services/PrintJobService.js';
import { AppError } from '../src/lib/errors.js';

const service = new PrintJobService();

// A print job that is being printed right now
const startedJob = {
  id: 3,
  orderNumber: 'ORD-2026-000102',
  productType: 'Mug',
  size: 'L',
  status: 'started',
  shipmentId: null,
};

beforeEach(() => {
  findUnique.mockReset();
  update.mockReset();
  bookShipment.mockReset();
  sendPrintedEvent.mockReset();
  // update() returns the job with the new values, like Prisma does
  update.mockImplementation(async ({ data }) => ({ ...startedJob, ...data }));
});

describe('markPrinted', () => {
  it('marks a started job as printed, books DHL and tells the control tower', async () => {
    findUnique.mockResolvedValue(startedJob);
    bookShipment.mockResolvedValue('SHP-000312');
    sendPrintedEvent.mockResolvedValue(undefined);

    const result = await service.markPrinted(3);

    expect(update).toHaveBeenCalledWith({ where: { id: 3 }, data: { status: 'printed' } });
    expect(update).toHaveBeenCalledWith({ where: { id: 3 }, data: { shipmentId: 'SHP-000312' } });
    expect(sendPrintedEvent).toHaveBeenCalledOnce();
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
    bookShipment.mockRejectedValue(new Error('400 Missing fields'));

    await expect(service.markPrinted(3)).rejects.toMatchObject({ status: 502, code: 'BOOKING_FAILED' });
    expect(update).toHaveBeenCalledWith({ where: { id: 3 }, data: { status: 'printed' } });
    expect(sendPrintedEvent).not.toHaveBeenCalled();
  });

  // E2 retry: a printed job without shipment_id can be booked again
  it('retries the DHL booking for a printed job without shipment_id', async () => {
    findUnique.mockResolvedValue({ ...startedJob, status: 'printed', shipmentId: null });
    bookShipment.mockResolvedValue('SHP-000313');
    sendPrintedEvent.mockResolvedValue(undefined);

    const result = await service.markPrinted(3);

    // The status is already printed, so it is not saved again; only the shipment_id is saved
    expect(update).toHaveBeenCalledTimes(1);
    expect(result.printJob.shipmentId).toBe('SHP-000313');
  });

  // E3: the control tower is down, but the booking is kept and the operator gets a warning
  it('keeps the booking and reports a warning when the control tower cannot be reached', async () => {
    findUnique.mockResolvedValue(startedJob);
    bookShipment.mockResolvedValue('SHP-000312');
    sendPrintedEvent.mockRejectedValue(new Error('fetch failed'));

    const result = await service.markPrinted(3);

    expect(result.printJob.shipmentId).toBe('SHP-000312');
    expect(result.controlTowerNotified).toBe(false);
    expect(result.controlTowerError).toBe('fetch failed');
  });
});
