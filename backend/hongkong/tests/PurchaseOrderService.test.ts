import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db, outboxService } = vi.hoisted(() => ({
  db: {
    purchaseOrder: { findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn(), create: vi.fn() },
    shipment: { create: vi.fn(), update: vi.fn() },
    processedMessage: { findUnique: vi.fn(), create: vi.fn() },
    setting: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
  // A fake outbox (S3-17): save gives the row back, deliverNow and deliverPending are set per test
  outboxService: { save: vi.fn(), deliverNow: vi.fn(), deliverPending: vi.fn() },
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/OutboxService.js', () => ({ outboxService }));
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
  vi.stubEnv('DHL_URL', ''); // no DHL booking here; tests/dhlDispatch.test.ts tests that
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  db.shipment.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 5, ...data }));
  outboxService.save.mockImplementation(async (target: string, messageType: string, data: object, _db: unknown, messageId?: string) => ({
    id: 9, target, messageType, payload: JSON.stringify({ meta: { message_id: messageId }, data }),
  }));
});

// What the outbox answers when every message arrives, or when the control tower is down
const delivered = [{ target: 'controltower', message_type: 'po_dispatched', delivered: true, error: null }];
const notDelivered = [{ target: 'controltower', message_type: 'po_dispatched', delivered: false, error: 'fetch failed' }];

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
    // First read inside the transaction, then the read that builds the answer
    db.purchaseOrder.findUnique.mockResolvedValueOnce(received).mockResolvedValue(dispatched);
    outboxService.deliverNow.mockResolvedValue(delivered);
  });

  it('creates one shipment with every line in full and an ETA 21 days out (default lead time), and marks the PO dispatched', async () => {
    db.setting.findUnique.mockResolvedValue(null);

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

  it('uses the lead time from the settings page for the ETA (US-HK-07)', async () => {
    db.setting.findUnique.mockResolvedValue({ id: 1, leadTimeDays: 14 });
    await service.dispatch('PO-2026-000045', NOW);
    expect(db.shipment.create.mock.calls[0][0].data.eta).toBe('2026-12-13');
  });

  it('saves po_dispatched in the outbox in the same transaction, with the shipment\'s message_id, and sends it right away (S3-17)', async () => {
    db.setting.findUnique.mockResolvedValue({ id: 1, leadTimeDays: 14 });

    const result = await service.dispatch('PO-2026-000045', NOW);

    const messageId = db.shipment.create.mock.calls[0][0].data.poDispatchedMessageId;
    expect(outboxService.save).toHaveBeenCalledWith('controltower', 'po_dispatched', {
      po_number: 'PO-2026-000045',
      lines: [
        { line_number: 1, sku: 'SKU02LW', quantity: 200 },
        { line_number: 2, sku: 'SKU01SB', quantity: 100 },
      ],
      dispatched_at: '2026-11-29T10:00:00.000Z',
      eta: '2026-12-13T00:00:00Z',
    }, db, messageId);
    expect(outboxService.deliverNow).toHaveBeenCalledWith([expect.objectContaining({ messageType: 'po_dispatched' })]);
    expect(result.controlTowerNotified).toBe(true);
  });

  it('keeps the dispatch when the control tower is down, and reports why; the outbox sends it again later', async () => {
    outboxService.deliverNow.mockResolvedValue(notDelivered);

    const result = await service.dispatch('PO-2026-000045', NOW);

    expect(db.purchaseOrder.update).toHaveBeenCalled();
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
    expect(outboxService.save).not.toHaveBeenCalled();
  });
});

describe('PurchaseOrderService.resendDispatchNotice', () => {
  it('sends the waiting messages right now and reports the notice delivered', async () => {
    const sent = { ...dispatched, shipments: [{ ...shipment, poDispatchedSentAt: NOW }] };
    db.purchaseOrder.findUnique.mockResolvedValueOnce(dispatched).mockResolvedValue(sent);
    outboxService.deliverPending.mockResolvedValue(delivered);

    const result = await service.resendDispatchNotice('PO-2026-000045');

    expect(outboxService.deliverPending).toHaveBeenCalled();
    expect(result.controlTowerNotified).toBe(true);
  });

  it('reports why the notice is still not delivered', async () => {
    db.purchaseOrder.findUnique.mockResolvedValue(dispatched);
    outboxService.deliverPending.mockResolvedValue(notDelivered);

    const result = await service.resendDispatchNotice('PO-2026-000045');

    expect(result).toMatchObject({ controlTowerNotified: false, controlTowerError: 'fetch failed' });
  });

  it('returns 409 when the purchase order is not dispatched yet', async () => {
    db.purchaseOrder.findUnique.mockResolvedValue({ ...received, shipments: [] });
    await expect(service.resendDispatchNotice('PO-2026-000045')).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(outboxService.deliverPending).not.toHaveBeenCalled();
  });

  it('returns 404 for an unknown purchase order', async () => {
    db.purchaseOrder.findUnique.mockResolvedValue(null);
    await expect(service.resendDispatchNotice('PO-2026-000099')).rejects.toMatchObject({ status: 404 });
  });
});
