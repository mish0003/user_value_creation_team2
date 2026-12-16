import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Dispatch books the DHL transport to the warehouse; a failed booking keeps the dispatch and warns
const { db, sendPoDispatched, bookDhlTransport } = vi.hoisted(() => ({
  db: {
    purchaseOrder: { findUnique: vi.fn(), update: vi.fn() },
    shipment: { create: vi.fn(), update: vi.fn() },
    setting: { findUnique: vi.fn() },
    $transaction: vi.fn(),
  },
  sendPoDispatched: vi.fn(),
  bookDhlTransport: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/partnerClients.js', () => ({ sendPoDispatched }));
vi.mock('../src/services/dhlClient.js', () => ({ bookDhlTransport }));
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

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation(async (work: (tx: typeof db) => Promise<unknown>) => work(db));
  db.purchaseOrder.findUnique.mockResolvedValueOnce(received).mockResolvedValue(dispatched);
  sendPoDispatched.mockResolvedValue(undefined);
});

describe('PurchaseOrderService.dispatch books DHL', () => {
  const service = new PurchaseOrderService();

  it('books the shipped units with DHL and returns the DHL shipment id', async () => {
    bookDhlTransport.mockResolvedValue('SHP-000313');

    const result = await service.dispatch('PO-2026-000045', NOW);

    expect(bookDhlTransport).toHaveBeenCalledWith({ poNumber: 'PO-2026-000045', lines: [{ sku: 'SKU02LW', quantity: 200 }, { sku: 'SKU01SB', quantity: 100 }] });
    expect(result).toMatchObject({ controlTowerNotified: true, dhlBooked: true, dhlShipmentId: 'SHP-000313' });
  });

  it('keeps the dispatch and still tells the control tower when DHL fails', async () => {
    bookDhlTransport.mockRejectedValue(new Error('400 order_number must match ORD-YYYY-NNNNNN'));

    const result = await service.dispatch('PO-2026-000045', NOW);

    expect(db.purchaseOrder.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { status: 'dispatched' } });
    expect(sendPoDispatched).toHaveBeenCalled();
    expect(result).toMatchObject({ controlTowerNotified: true, dhlBooked: false, dhlError: '400 order_number must match ORD-YYYY-NNNNNN' });
  });

  it('books nothing and reports nothing when DHL_URL is not set', async () => {
    bookDhlTransport.mockResolvedValue(null);
    const result = await service.dispatch('PO-2026-000045', NOW);
    expect(result.dhlBooked).toBeUndefined();
  });

  it('does not book DHL when the dispatch is refused', async () => {
    db.purchaseOrder.findUnique.mockReset().mockResolvedValue({ ...received, status: 'dispatched' });
    await expect(service.dispatch('PO-2026-000045', NOW)).rejects.toMatchObject({ status: 409 });
    expect(bookDhlTransport).not.toHaveBeenCalled();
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

  it('says which DHL shipment was booked', async () => {
    bookDhlTransport.mockResolvedValue('SHP-000313');
    const body = await dispatchThroughHttp();
    expect(body.data).toMatchObject({ control_tower_notified: true, dhl_booked: true, dhl_shipment_id: 'SHP-000313', warning: null });
  });

  it('warns when DHL could not book the transport', async () => {
    bookDhlTransport.mockRejectedValue(new Error('fetch failed'));
    const body = await dispatchThroughHttp();
    expect(body.data).toMatchObject({ dhl_booked: false, dhl_shipment_id: null });
    expect(body.data.warning).toBe('DHL could not book the transport to the warehouse: fetch failed. Book it in the DHL app.');
  });
});
