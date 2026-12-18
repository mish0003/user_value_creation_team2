import { beforeEach, describe, expect, it, vi } from 'vitest';

// US-HK-11: dispatch fewer units than ordered. Rules, and the service with a fake database and control tower.
const { db, outboxService } = vi.hoisted(() => ({
  db: {
    purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
    shipment: { create: vi.fn(), update: vi.fn() },
    setting: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
  // A fake outbox (S3-17): the dispatch notice is saved there and sent right away
  outboxService: { save: vi.fn(), deliverNow: vi.fn(), deliverPending: vi.fn() },
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/OutboxService.js', () => ({ outboxService }));
import { resolveDispatchQuantities } from '../src/lib/partialDispatch.js';
import { PurchaseOrderService } from '../src/services/PurchaseOrderService.js';

const lines = [
  { id: 11, lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
  { id: 12, lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
];

describe('resolveDispatchQuantities', () => {
  it('ships every line in full without quantities (the normal Dispatch button)', () => {
    expect([...resolveDispatchQuantities(lines)]).toEqual([[11, 200], [12, 100]]);
  });

  it('ships the entered quantity, and a line that is not listed in full', () => {
    expect([...resolveDispatchQuantities(lines, [{ lineNumber: 2, quantity: 60 }])]).toEqual([[11, 200], [12, 60]]);
  });

  it.each([
    [[{ lineNumber: 2, quantity: 101 }], 'Line 2 (SKU01SB): ship 1 to 100 units', 'lines.0.quantity'],
    [[{ lineNumber: 2, quantity: 0 }], 'Line 2 (SKU01SB): ship 1 to 100 units', 'lines.0.quantity'],
    [[{ lineNumber: 3, quantity: 5 }], 'Line 3 is not on this purchase order', 'lines.0.line_number'],
    [[{ lineNumber: 1, quantity: 5 }, { lineNumber: 1, quantity: 6 }], 'Line 1 is listed twice', 'lines.1.line_number'],
  ])('refuses %j with 400 and names the field', (requested, message, field) => {
    expect(() => resolveDispatchQuantities(lines, requested)).toThrow(
      expect.objectContaining({ status: 400, code: 'VALIDATION_ERROR', message, details: [{ field, message }] }),
    );
  });
});

describe('PurchaseOrderService.dispatch with fewer units (US-HK-11)', () => {
  const service = new PurchaseOrderService();
  const NOW = new Date('2026-11-29T10:00:00Z');
  const received = { id: 1, poNumber: 'PO-2026-000045', status: 'received', lines };
  // What the database returns after the dispatch: line 2 shipped 60 of 100
  const shipment = {
    id: 5, eta: '2026-12-14', dispatchedAt: NOW, poDispatchedMessageId: 'msg-1', poDispatchedSentAt: null,
    lines: [
      { quantity: 200, purchaseOrderLine: lines[0] },
      { quantity: 60, purchaseOrderLine: lines[1] },
    ],
  };
  const dispatched = { ...received, status: 'dispatched', shipments: [shipment] };

  beforeEach(() => {
    vi.resetAllMocks();
    db.$transaction.mockImplementation(async (work: (tx: typeof db) => Promise<unknown>) => work(db));
    vi.stubEnv('DHL_URL', '');
    db.purchaseOrder.findUnique.mockResolvedValueOnce(received).mockResolvedValue(dispatched);
    db.shipment.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 5, ...data }));
    outboxService.save.mockImplementation(async (target: string, messageType: string) => ({ id: 9, target, messageType, payload: '{}' }));
    outboxService.deliverNow.mockResolvedValue([{ target: 'controltower', message_type: 'po_dispatched', delivered: true, error: null }]);
  });

  it('creates the shipment with the entered quantity and still marks the purchase order dispatched', async () => {
    await service.dispatch('PO-2026-000045', NOW, [{ lineNumber: 2, quantity: 60 }]);

    expect(db.shipment.create.mock.calls[0][0].data.lines.create).toEqual([
      { purchaseOrderLineId: 11, quantity: 200 },
      { purchaseOrderLineId: 12, quantity: 60 },
    ]);
    expect(db.purchaseOrder.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { status: 'dispatched' } });
  });

  it('tells the control tower the ordered quantity of the line that was shipped short', async () => {
    await service.dispatch('PO-2026-000045', NOW, [{ lineNumber: 2, quantity: 60 }]);

    const notice = outboxService.save.mock.calls.find((call: unknown[]) => call[1] === 'po_dispatched')!;
    expect(notice[2].lines).toEqual([
      { line_number: 1, sku: 'SKU02LW', quantity: 200 },
      { line_number: 2, sku: 'SKU01SB', quantity: 60, ordered_quantity: 100 },
    ]);
  });

  it('saves nothing when a quantity is too high', async () => {
    await expect(service.dispatch('PO-2026-000045', NOW, [{ lineNumber: 2, quantity: 150 }]))
      .rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(db.shipment.create).not.toHaveBeenCalled();
    expect(db.purchaseOrder.update).not.toHaveBeenCalled();
    expect(outboxService.save).not.toHaveBeenCalled();
  });
});
