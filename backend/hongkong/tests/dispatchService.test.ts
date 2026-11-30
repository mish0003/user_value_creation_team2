import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake control tower, so the test needs no SQLite and no running control tower.
// vi.hoisted makes the fake functions exist before vi.mock runs.
const db = vi.hoisted(() => ({
  purchaseOrderFindUnique: vi.fn(),
  purchaseOrderUpdate: vi.fn(),
  shipmentFindFirst: vi.fn(),
  shipmentCreate: vi.fn(),
  shipmentUpdate: vi.fn(),
  sendPoDispatched: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => {
  const prisma = {
    purchaseOrder: { findUnique: db.purchaseOrderFindUnique, update: db.purchaseOrderUpdate },
    shipment: { findFirst: db.shipmentFindFirst, create: db.shipmentCreate, update: db.shipmentUpdate },
    // The transaction runs the callback with the same fake client
    $transaction: async (callback: (tx: unknown) => unknown) => callback(prisma),
  };
  return { prisma };
});
vi.mock('../src/services/controlTowerClient.js', () => ({ sendPoDispatched: db.sendPoDispatched }));

import { DispatchService } from '../src/services/DispatchService.js';

const service = new DispatchService();
const now = new Date('2026-11-28T11:00:00Z');

const receivedOrder = {
  id: 7,
  poNumber: 'PO-2026-000045',
  status: 'received',
  lines: [
    { id: 11, lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
    { id: 12, lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
  ],
};

// create() returns the new shipment with its lines, like Prisma does with "include"
function fakeCreatedShipment({ data }: { data: Record<string, unknown> }) {
  return {
    id: 2,
    asnNumber: data.asnNumber,
    eta: data.eta,
    dispatchedAt: data.dispatchedAt,
    poDispatchedMessageId: data.poDispatchedMessageId,
    poDispatchedSentAt: null,
    lines: receivedOrder.lines.map((line) => ({
      quantity: line.quantity,
      purchaseOrderLine: { lineNumber: line.lineNumber, sku: line.sku },
    })),
  };
}

beforeEach(() => {
  Object.values(db).forEach((fn) => fn.mockReset());
  db.shipmentFindFirst.mockResolvedValue({ id: 1 });
  db.shipmentCreate.mockImplementation(async (args) => fakeCreatedShipment(args));
});

describe('dispatch', () => {
  it('saves a shipment for the whole order, sets it to dispatched and tells the control tower', async () => {
    db.purchaseOrderFindUnique.mockResolvedValue(receivedOrder);
    db.sendPoDispatched.mockResolvedValue(undefined);

    const result = await service.dispatch('PO-2026-000045', '2026-12-12', now);

    const created = db.shipmentCreate.mock.calls[0][0].data;
    expect(created.asnNumber).toBe('ASN-000002');
    expect(created.eta).toBe('2026-12-12');
    expect(created.lines.create).toEqual([
      { purchaseOrderLineId: 11, quantity: 200 },
      { purchaseOrderLineId: 12, quantity: 100 },
    ]);
    expect(db.purchaseOrderUpdate).toHaveBeenCalledWith({ where: { id: 7 }, data: { status: 'dispatched' } });

    const sentNotice = db.sendPoDispatched.mock.calls[0][0];
    expect(sentNotice.messageId).toBe(created.poDispatchedMessageId);
    expect(sentNotice.lines).toEqual([
      { lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
      { lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
    ]);
    expect(db.shipmentUpdate).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ asnNumber: 'ASN-000002', controlTowerNotified: true });
  });

  it('gives the first shipment ASN-000001 when there are no shipments yet', async () => {
    db.purchaseOrderFindUnique.mockResolvedValue(receivedOrder);
    db.shipmentFindFirst.mockResolvedValue(null);

    await service.dispatch('PO-2026-000045', '2026-12-12', now);

    expect(db.shipmentCreate.mock.calls[0][0].data.asnNumber).toBe('ASN-000001');
  });

  // E3: the shipment is kept, the page gets a warning and can resend
  it('keeps the shipment and reports a warning when the control tower cannot be reached', async () => {
    db.purchaseOrderFindUnique.mockResolvedValue(receivedOrder);
    db.sendPoDispatched.mockRejectedValue(new Error('fetch failed'));

    const result = await service.dispatch('PO-2026-000045', '2026-12-12', now);

    expect(db.shipmentCreate).toHaveBeenCalledOnce();
    expect(db.shipmentUpdate).not.toHaveBeenCalled();
    expect(result).toMatchObject({ controlTowerNotified: false, controlTowerError: 'fetch failed' });
  });

  // BR4 / E1
  it('refuses an ETA before today with 400 VALIDATION_ERROR and saves nothing', async () => {
    await expect(service.dispatch('PO-2026-000045', '2026-11-27', now)).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
    });
    expect(db.purchaseOrderFindUnique).not.toHaveBeenCalled();
    expect(db.shipmentCreate).not.toHaveBeenCalled();
  });

  it('returns 404 NOT_FOUND for an unknown purchase order', async () => {
    db.purchaseOrderFindUnique.mockResolvedValue(null);

    await expect(service.dispatch('PO-2026-999999', '2026-12-12', now)).rejects.toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
  });

  // BR1
  it('refuses a purchase order that is already dispatched with 409 INVALID_STATUS', async () => {
    db.purchaseOrderFindUnique.mockResolvedValue({ ...receivedOrder, status: 'dispatched' });

    await expect(service.dispatch('PO-2026-000045', '2026-12-12', now)).rejects.toMatchObject({
      status: 409,
      code: 'INVALID_STATUS',
    });
    expect(db.shipmentCreate).not.toHaveBeenCalled();
    expect(db.sendPoDispatched).not.toHaveBeenCalled();
  });
});

describe('resendNotice', () => {
  const unsentShipment = fakeCreatedShipment({
    data: {
      asnNumber: 'ASN-000002',
      eta: '2026-12-12',
      dispatchedAt: now,
      poDispatchedMessageId: 'b3f1c2e4-7a9d-4c1e-9f0a-2d6e8b5c4a11',
    },
  });

  it('sends po_dispatched again with the original message_id', async () => {
    db.shipmentFindFirst.mockResolvedValue(unsentShipment);
    db.sendPoDispatched.mockResolvedValue(undefined);

    const result = await service.resendNotice('PO-2026-000045');

    expect(db.sendPoDispatched.mock.calls[0][0].messageId).toBe('b3f1c2e4-7a9d-4c1e-9f0a-2d6e8b5c4a11');
    expect(db.shipmentUpdate).toHaveBeenCalledOnce();
    expect(result.controlTowerNotified).toBe(true);
  });

  it('refuses to resend a notice that already arrived with 409 ALREADY_SENT', async () => {
    db.shipmentFindFirst.mockResolvedValue({ ...unsentShipment, poDispatchedSentAt: now });

    await expect(service.resendNotice('PO-2026-000045')).rejects.toMatchObject({ status: 409, code: 'ALREADY_SENT' });
    expect(db.sendPoDispatched).not.toHaveBeenCalled();
  });

  it('returns 404 NOT_FOUND when the purchase order has no shipment', async () => {
    db.shipmentFindFirst.mockResolvedValue(null);

    await expect(service.resendNotice('PO-2026-000045')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});
