import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, outboxService } = vi.hoisted(() => ({
  db: { shipment: { updateMany: vi.fn() }, $transaction: vi.fn() },
  // A fake outbox (S3-17): the customs message is saved there with the change, then sent right away
  outboxService: { save: vi.fn(), deliverNow: vi.fn() },
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/OutboxService.js', () => ({ outboxService }));
import { CustomsService } from '../src/services/CustomsService.js';
import type { PurchaseOrderService } from '../src/services/PurchaseOrderService.js';

const NOW = new Date('2026-12-07T10:00:00Z');
const shipment = {
  id: 5, asnNumber: 'ASN-000044', status: 'in_transit', customsLocation: null, customsReleaseDate: null,
  lines: [{ quantity: 300, purchaseOrderLine: { lineNumber: 1, sku: 'SKU02LW' } }],
};
const dispatched = { poNumber: 'PO-2026-000044', status: 'dispatched', shipments: [shipment] };
const inCustoms = { ...dispatched, shipments: [{ ...shipment, status: 'in_customs', customsLocation: 'Port of Rotterdam', customsReleaseDate: '2026-12-12' }] };

const getPurchaseOrder = vi.fn();
const service = new CustomsService({ getPurchaseOrder } as unknown as PurchaseOrderService);
const holdInput = { customsLocation: 'Port of Rotterdam', expectedReleaseDate: '2026-12-12' };

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (work: (tx: typeof db) => Promise<unknown>) => work(db));
  db.shipment.updateMany.mockResolvedValue({ count: 1 });
  outboxService.save.mockImplementation(async (target: string, messageType: string) => ({ id: 9, target, messageType, payload: '{}' }));
  outboxService.deliverNow.mockResolvedValue([{ target: 'controltower', message_type: 'customs_hold', delivered: true, error: null }]);
});

describe('CustomsService.placeHold (US-HK-09)', () => {
  it('holds the newest shipment, saves customs_hold with its lines in the outbox in the same transaction, and sends it', async () => {
    getPurchaseOrder.mockResolvedValueOnce(dispatched).mockResolvedValueOnce(inCustoms);

    const result = await service.placeHold('PO-2026-000044', holdInput, NOW);

    expect(db.shipment.updateMany).toHaveBeenCalledWith({
      where: { id: 5, status: 'in_transit' },
      data: { status: 'in_customs', customsLocation: 'Port of Rotterdam', customsReleaseDate: '2026-12-12' },
    });
    expect(outboxService.save).toHaveBeenCalledWith('controltower', 'customs_hold', {
      po_number: 'PO-2026-000044',
      asn_number: 'ASN-000044',
      lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 300 }],
      customs_location: 'Port of Rotterdam',
      expected_release_date: '2026-12-12',
      held_at: '2026-12-07T10:00:00.000Z',
    }, db);
    expect(outboxService.deliverNow).toHaveBeenCalledWith([expect.objectContaining({ messageType: 'customs_hold' })]);
    expect(result).toEqual({ purchaseOrder: inCustoms, controlTowerNotified: true });
  });

  it('keeps the hold and reports the reason when the control tower is down; the outbox sends it again later', async () => {
    getPurchaseOrder.mockResolvedValueOnce(dispatched).mockResolvedValueOnce(inCustoms);
    outboxService.deliverNow.mockResolvedValue([{ target: 'controltower', message_type: 'customs_hold', delivered: false, error: 'fetch failed' }]);

    const result = await service.placeHold('PO-2026-000044', holdInput, NOW);

    expect(db.shipment.updateMany).toHaveBeenCalled();
    expect(result).toEqual({ purchaseOrder: inCustoms, controlTowerNotified: false, controlTowerError: 'fetch failed' });
  });

  it('refuses a shipment that is already held, without sending anything', async () => {
    getPurchaseOrder.mockResolvedValue(inCustoms);
    await expect(service.placeHold('PO-2026-000044', holdInput, NOW)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(db.shipment.updateMany).not.toHaveBeenCalled();
    expect(outboxService.save).not.toHaveBeenCalled();
  });

  it('holds the shipment once when two clicks arrive at the same moment', async () => {
    getPurchaseOrder.mockResolvedValue(dispatched);
    db.shipment.updateMany.mockResolvedValue({ count: 0 }); // the other click changed it first
    await expect(service.placeHold('PO-2026-000044', holdInput, NOW)).rejects.toMatchObject({ status: 409 });
    expect(outboxService.save).not.toHaveBeenCalled();
  });

  it('refuses a purchase order that is not dispatched yet', async () => {
    getPurchaseOrder.mockResolvedValue({ ...dispatched, status: 'received', shipments: [] });
    await expect(service.placeHold('PO-2026-000044', holdInput, NOW)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
  });

  it('returns 404 for an unknown purchase order', async () => {
    getPurchaseOrder.mockResolvedValue(null);
    await expect(service.placeHold('PO-2026-999999', holdInput, NOW)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});

describe('CustomsService.release (US-HK-10)', () => {
  it('puts the shipment back in transit, clears the customs details and saves and sends customs_released', async () => {
    getPurchaseOrder.mockResolvedValueOnce(inCustoms).mockResolvedValueOnce(dispatched);

    const result = await service.release('PO-2026-000044', NOW);

    expect(db.shipment.updateMany).toHaveBeenCalledWith({
      where: { id: 5, status: 'in_customs' },
      data: { status: 'in_transit', customsLocation: null, customsReleaseDate: null },
    });
    expect(outboxService.save).toHaveBeenCalledWith('controltower', 'customs_released', {
      po_number: 'PO-2026-000044',
      asn_number: 'ASN-000044',
      lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 300 }],
      released_at: '2026-12-07T10:00:00.000Z',
    }, db);
    expect(result.controlTowerNotified).toBe(true);
  });

  it('refuses a shipment that is not held in customs', async () => {
    getPurchaseOrder.mockResolvedValue(dispatched);
    await expect(service.release('PO-2026-000044', NOW)).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(outboxService.save).not.toHaveBeenCalled();
  });
});
