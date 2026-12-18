import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Dispatch books the DHL transport to the warehouse through the outbox (S3-17); a failed booking keeps the dispatch,
// warns, and the outbox sends the booking again later
const { db, outboxService } = vi.hoisted(() => ({
  db: {
    purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
    shipment: { create: vi.fn(), update: vi.fn() },
    setting: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
  outboxService: { save: vi.fn(), deliverNow: vi.fn(), deliverPending: vi.fn() },
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/OutboxService.js', () => ({ outboxService }));
import { PurchaseOrderService } from '../src/services/PurchaseOrderService.js';
import { app } from '../src/app.js';

const NOW = new Date('2026-11-29T10:00:00Z');
const lines = [
  { id: 11, lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
  { id: 12, lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
];
const received = { id: 1, poNumber: 'PO-2026-000045', status: 'received', plannedDispatchDate: '2026-12-18', receivedAt: NOW, updatedAt: NOW, lines };
const shipment = {
  id: 5, eta: '2026-12-14', dispatchedAt: NOW, poDispatchedMessageId: 'msg-1', poDispatchedSentAt: NOW,
  lines: [{ quantity: 200, purchaseOrderLine: lines[0] }, { quantity: 100, purchaseOrderLine: lines[1] }],
};
const dispatched = { ...received, status: 'dispatched', shipments: [shipment] };

// What the outbox answers for the DHL booking and the dispatch notice
function outboxAnswers(dhl: { delivered: boolean; error: string | null }) {
  outboxService.deliverNow.mockResolvedValue([
    { target: 'dhl', message_type: 'create_booking', ...dhl },
    { target: 'controltower', message_type: 'po_dispatched', delivered: true, error: null },
  ]);
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('DHL_URL', 'http://dhl:3005');
  db.$transaction.mockImplementation(async (work: (tx: typeof db) => Promise<unknown>) => work(db));
  db.purchaseOrder.findUnique.mockResolvedValueOnce(received).mockResolvedValue(dispatched);
  db.shipment.create.mockImplementation(async ({ data }: { data: object }) => ({ id: 5, ...data }));
  outboxService.save.mockImplementation(async (target: string, messageType: string) => ({ id: 9, target, messageType, payload: '{}' }));
  outboxAnswers({ delivered: true, error: null });
});

describe('PurchaseOrderService.dispatch books DHL', () => {
  const service = new PurchaseOrderService();

  it('saves the booking of the shipped units in the outbox together with the dispatch, and sends it right away', async () => {
    const result = await service.dispatch('PO-2026-000045', NOW);

    expect(outboxService.save).toHaveBeenCalledWith('dhl', 'create_booking', expect.objectContaining({
      order_number: 'PO-2026-000045',
      leg: 'hk_to_warehouse',
      product_type: 'Blanks: SKU02LW × 200, SKU01SB × 100',
    }), db);
    expect(outboxService.deliverNow.mock.calls[0][0].map((row: { messageType: string }) => row.messageType))
      .toEqual(['create_booking', 'po_dispatched']);
    expect(result).toMatchObject({ controlTowerNotified: true, dhlBooked: true });
  });

  it('keeps the dispatch and still tells the control tower when DHL is down', async () => {
    outboxAnswers({ delivered: false, error: 'fetch failed' });

    const result = await service.dispatch('PO-2026-000045', NOW);

    expect(db.purchaseOrder.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { status: 'dispatched' } });
    expect(result).toMatchObject({ controlTowerNotified: true, dhlBooked: false, dhlError: 'fetch failed' });
  });

  it('books nothing and reports nothing when DHL_URL is not set', async () => {
    vi.stubEnv('DHL_URL', '');
    outboxService.deliverNow.mockResolvedValue([{ target: 'controltower', message_type: 'po_dispatched', delivered: true, error: null }]);

    const result = await service.dispatch('PO-2026-000045', NOW);

    expect(outboxService.save).not.toHaveBeenCalledWith('dhl', expect.anything(), expect.anything(), expect.anything());
    expect(result.dhlBooked).toBeUndefined();
  });

  it('does not book DHL when the dispatch is refused', async () => {
    db.purchaseOrder.findUnique.mockReset().mockResolvedValue({ ...received, status: 'dispatched' });
    await expect(service.dispatch('PO-2026-000045', NOW)).rejects.toMatchObject({ status: 409 });
    expect(outboxService.save).not.toHaveBeenCalled();
  });
});

describe('POST /api/purchase-orders/{po_number}/dispatch answer', () => {
  async function dispatchThroughHttp() {
    const server: Server = app.listen(0);
    try {
      const url = `http://localhost:${(server.address() as AddressInfo).port}/api/purchase-orders/PO-2026-000045/dispatch`;
      return await (await fetch(url, { method: 'POST' })).json();
    } finally {
      server.close();
    }
  }

  it('says that DHL booked the transport', async () => {
    const body = await dispatchThroughHttp();
    expect(body.data).toMatchObject({ control_tower_notified: true, dhl_booked: true, warning: null });
  });

  it('warns when DHL could not book the transport yet, and that it is sent again automatically', async () => {
    outboxAnswers({ delivered: false, error: 'fetch failed' });
    const body = await dispatchThroughHttp();
    expect(body.data).toMatchObject({ dhl_booked: false });
    expect(body.data.warning).toBe('DHL could not book the transport to the warehouse yet: fetch failed. The booking is sent again automatically.');
  });
});
