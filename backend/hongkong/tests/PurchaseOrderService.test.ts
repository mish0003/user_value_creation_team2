import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, sendPoDispatched } = vi.hoisted(() => ({
  db: {
    purchaseOrder: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    shipment: { create: vi.fn(), update: vi.fn() },
    processedMessage: { findUnique: vi.fn(), create: vi.fn() },
    setting: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
  sendPoDispatched: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/partnerClients.js', () => ({ sendPoDispatched }));
import { PurchaseOrderService } from '../src/services/PurchaseOrderService.js';

const service = new PurchaseOrderService();
const NOW = new Date('2026-11-29T10:00:00Z');

const lines = [
  { id: 11, lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
  { id: 12, lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
];
const received = { id: 1, poNumber: 'PO-2026-000045', status: 'received', lines };
const shipment = {
  id: 5, eta: '2026-12-14', dispatchedAt: NOW, poDispatchedMessageId: 'msg-1', poDispatchedSentAt: null,
  lines: [
    { quantity: 200, purchaseOrderLine: lines[0] },
    { quantity: 100, purchaseOrderLine: lines[1] },
  ],
};
const dispatched = { ...received, status: 'dispatched', shipments: [shipment] };

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
});

describe('PurchaseOrderService.receivePurchaseOrder (US-HK-02)', () => {
  const RECEIVED_AT = new Date('2026-12-03T02:00:00Z');
  const newPurchaseOrder = {
    messageId: '7c1e4b2a-9d3f-4a8e-b6c5-2f1d0e9a8b7c',
    source: 'warehouse',
    poNumber: 'PO-2026-000047',
    lines: [
      { lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
      { lineNumber: 2, sku: 'SKU03MP', quantity: 50 },
    ],
  };

  beforeEach(() => {
    // Nothing was received before; create() gives back what it saved
    db.processedMessage.findUnique.mockResolvedValue(null);
    db.purchaseOrder.findUnique.mockResolvedValue(null);
    db.purchaseOrder.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: 7, ...data }));
  });

  it('saves the order as received with its lines and the message_id, dispatch planned after the lead time from settings', async () => {
    db.setting.findUnique.mockResolvedValue({ id: 1, leadTimeDays: 14 });

    const saved = await service.receivePurchaseOrder(newPurchaseOrder, RECEIVED_AT);

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.processedMessage.create).toHaveBeenCalledWith({
      data: { messageId: '7c1e4b2a-9d3f-4a8e-b6c5-2f1d0e9a8b7c', messageType: 'create_purchase_order', source: 'warehouse' },
    });
    expect(db.purchaseOrder.create).toHaveBeenCalledWith({
      data: {
        poNumber: 'PO-2026-000047',
        status: 'received',
        receivedAt: RECEIVED_AT,
        plannedDispatchDate: '2026-12-17',
        lines: { create: newPurchaseOrder.lines },
      },
    });
    expect(saved).toMatchObject({ poNumber: 'PO-2026-000047', status: 'received', plannedDispatchDate: '2026-12-17' });
  });

  it('plans 21 days (3 weeks) when settings has no lead time yet', async () => {
    db.setting.findUnique.mockResolvedValue(null);
    const saved = await service.receivePurchaseOrder(newPurchaseOrder, RECEIVED_AT);
    expect(saved.plannedDispatchDate).toBe('2026-12-24');
  });

  it('returns 409 DUPLICATE when the message_id was already processed, and saves nothing', async () => {
    db.processedMessage.findUnique.mockResolvedValue({ messageId: newPurchaseOrder.messageId });

    await expect(service.receivePurchaseOrder(newPurchaseOrder, RECEIVED_AT)).rejects.toMatchObject({
      status: 409, code: 'DUPLICATE', details: [{ po_number: 'PO-2026-000047' }],
    });
    expect(db.purchaseOrder.create).not.toHaveBeenCalled();
    expect(db.processedMessage.create).not.toHaveBeenCalled();
  });

  it('returns 409 DUPLICATE when the po_number was already received with another message_id', async () => {
    db.purchaseOrder.findUnique.mockResolvedValue({ id: 3, poNumber: 'PO-2026-000047' });

    await expect(service.receivePurchaseOrder(newPurchaseOrder, RECEIVED_AT)).rejects.toMatchObject({
      status: 409, code: 'DUPLICATE', message: 'Purchase order PO-2026-000047 was already received',
    });
    expect(db.purchaseOrder.create).not.toHaveBeenCalled();
  });

  it('returns 409 DUPLICATE when two copies arrive at once and the database stops the second one', async () => {
    db.setting.findUnique.mockResolvedValue(null);
    db.purchaseOrder.create.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));

    await expect(service.receivePurchaseOrder(newPurchaseOrder, RECEIVED_AT)).rejects.toMatchObject({ status: 409, code: 'DUPLICATE' });
  });

  it('passes other database errors on, so the route answers 500 (E3)', async () => {
    db.setting.findUnique.mockRejectedValue(new Error('database is locked'));
    await expect(service.receivePurchaseOrder(newPurchaseOrder, RECEIVED_AT)).rejects.toThrow('database is locked');
  });
});

describe('PurchaseOrderService.dispatch', () => {
  beforeEach(() => {
    // First read inside the transaction, then the reads that build the answer
    db.purchaseOrder.findUnique.mockResolvedValueOnce(received).mockResolvedValue(dispatched);
  });

  it('creates one shipment with every line in full and an ETA 21 days out (default lead time), and marks the PO dispatched', async () => {
    db.setting.findUnique.mockResolvedValue(null);
    sendPoDispatched.mockResolvedValue(undefined);

    await service.dispatch('PO-2026-000045', NOW);

    const data = db.shipment.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ asnNumber: 'ASN-000045', purchaseOrderId: 1, eta: '2026-12-20', dispatchedAt: NOW });
    expect(data.poDispatchedMessageId).toMatch(/^[0-9a-f-]{36}$/);
    expect(data.lines.create).toEqual([
      { purchaseOrderLineId: 11, quantity: 200 },
      { purchaseOrderLineId: 12, quantity: 100 },
    ]);
    expect(db.purchaseOrder.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { status: 'dispatched' } });
  });

  it('uses the lead time from the settings page for the ETA, not TRANSIT_DAYS (US-HK-07)', async () => {
    db.setting.findUnique.mockResolvedValue({ id: 1, leadTimeDays: 14 });
    vi.stubEnv('TRANSIT_DAYS', '30');
    sendPoDispatched.mockResolvedValue(undefined);
    await service.dispatch('PO-2026-000045', NOW);
    expect(db.shipment.create.mock.calls[0][0].data.eta).toBe('2026-12-13');
  });

  it('sends po_dispatched with the shipped lines and records that it was delivered', async () => {
    sendPoDispatched.mockResolvedValue(undefined);

    const result = await service.dispatch('PO-2026-000045', NOW);

    expect(sendPoDispatched).toHaveBeenCalledWith({
      messageId: 'msg-1', poNumber: 'PO-2026-000045', dispatchedAt: NOW, eta: '2026-12-14',
      lines: [
        { line_number: 1, sku: 'SKU02LW', quantity: 200 },
        { line_number: 2, sku: 'SKU01SB', quantity: 100 },
      ],
    });
    expect(db.shipment.update).toHaveBeenCalledWith({ where: { id: 5 }, data: { poDispatchedSentAt: expect.any(Date) } });
    expect(result.controlTowerNotified).toBe(true);
  });

  it('keeps the dispatch when the control tower is down, and reports why', async () => {
    sendPoDispatched.mockRejectedValue(new Error('fetch failed'));

    const result = await service.dispatch('PO-2026-000045', NOW);

    expect(db.purchaseOrder.update).toHaveBeenCalled();
    expect(db.shipment.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ controlTowerNotified: false, controlTowerError: 'fetch failed' });
  });
});

describe('PurchaseOrderService.dispatch errors', () => {
  it('returns 404 for an unknown purchase order', async () => {
    db.purchaseOrder.findUnique.mockResolvedValue(null);
    await expect(service.dispatch('PO-2026-000099', NOW)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('returns 409 DUPLICATE when the purchase order was already dispatched', async () => {
    db.purchaseOrder.findUnique.mockResolvedValue({ ...received, status: 'dispatched' });
    await expect(service.dispatch('PO-2026-000045', NOW)).rejects.toMatchObject({ status: 409, code: 'DUPLICATE' });
    expect(db.shipment.create).not.toHaveBeenCalled();
  });
});

describe('PurchaseOrderService.resendDispatchNotice', () => {
  it('sends the notice again with the original message_id', async () => {
    db.purchaseOrder.findUnique.mockResolvedValue(dispatched);
    sendPoDispatched.mockResolvedValue(undefined);

    const result = await service.resendDispatchNotice('PO-2026-000045');

    expect(sendPoDispatched.mock.calls[0][0].messageId).toBe('msg-1');
    expect(result.controlTowerNotified).toBe(true);
  });

  it('returns 409 when the purchase order is not dispatched yet', async () => {
    db.purchaseOrder.findUnique.mockResolvedValue({ ...received, shipments: [] });
    await expect(service.resendDispatchNotice('PO-2026-000045')).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(sendPoDispatched).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown purchase order', async () => {
    db.purchaseOrder.findUnique.mockResolvedValue(null);
    await expect(service.resendDispatchNotice('PO-2026-000099')).rejects.toMatchObject({ status: 404 });
  });
});
