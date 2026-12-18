import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake outbox, so the test needs no SQLite and no network.
// $transaction runs the callback with the same fake "tx", like Prisma does with the real database.
const { tx, deliver } = vi.hoisted(() => ({
  tx: {
    replenishmentOrder: { findMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    replenishmentOrderLine: { update: vi.fn() },
    inventory: { findUnique: vi.fn(), update: vi.fn() },
    stockMovement: { create: vi.fn() },
    warehouseAlert: { create: vi.fn() },
    outboxMessage: { create: vi.fn() },
  },
  deliver: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({
  prisma: { ...tx, $transaction: vi.fn(async (callback: (t: typeof tx) => unknown) => callback(tx)) },
}));
vi.mock('../src/services/OutboxService.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/OutboxService.js')>()),
  outboxService: { deliver },
}));

import { PurchaseOrderService } from '../src/services/PurchaseOrderService.js';
import { AppError } from '../src/lib/errors.js';
import { deliversAll, failsFor, savedData, savesOutboxRows } from './fakeOutbox.js';

const service = new PurchaseOrderService();

// PO-2026-000045 from the seed: 200 mugs (stock id 3) and 100 small stuffed animals (stock id 1), still in Hong Kong
const order = {
  id: 2,
  poNumber: 'PO-2026-000045',
  status: 'SENT_TO_SUPPLIER',
  lines: [
    { id: 21, lineNumber: 1, stockId: 3, requestedQuantity: 200, receivedQuantity: null, stock: { sku: 'SKU02LW' } },
    { id: 22, lineNumber: 2, stockId: 1, requestedQuantity: 100, receivedQuantity: null, stock: { sku: 'SKU01SB' } },
  ],
};
const mug = { id: 3, quantityInTransit: 300, quantityHongKong: 200 };
const animal = { id: 1, quantityInTransit: 0, quantityHongKong: 100 };

// Everything arrived as ordered
const fullReceipt = [
  { lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
  { lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
];

beforeEach(() => {
  vi.clearAllMocks();
  tx.replenishmentOrder.findUnique.mockResolvedValue(order);
  tx.inventory.findUnique.mockImplementation(async ({ where }: { where: { id: number } }) => (where.id === 3 ? mug : animal));
  tx.outboxMessage.create.mockImplementation(savesOutboxRows());
  deliver.mockImplementation(deliversAll());
});

describe('receiveGoods', () => {
  it('raises the stock in Middelburg and takes it off in transit first, then Hong Kong', async () => {
    await service.receiveGoods('PO-2026-000045', fullReceipt, 'Jan de Vries');

    // Mugs: 300 in transit is enough for 200
    expect(tx.inventory.update).toHaveBeenCalledWith({
      where: { id: 3 },
      data: { quantityOnHand: { increment: 200 }, quantityInTransit: { decrement: 200 }, quantityHongKong: { decrement: 0 } },
    });
    // Stuffed animals: nothing in transit, so all 100 come off Hong Kong
    expect(tx.inventory.update).toHaveBeenCalledWith({
      where: { id: 1 },
      data: { quantityOnHand: { increment: 100 }, quantityInTransit: { decrement: 0 }, quantityHongKong: { decrement: 100 } },
    });
  });

  it('writes a RECEIPT movement per line, linked to the purchase order', async () => {
    await service.receiveGoods('PO-2026-000045', fullReceipt, 'Jan de Vries');

    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: { stockId: 3, replenishmentId: 2, movementType: 'RECEIPT', quantityChange: 200, operatorId: 'Jan de Vries' },
    });
    expect(tx.stockMovement.create).toHaveBeenCalledTimes(2);
  });

  it('fills received_quantity and sets the purchase order to RECEIVED', async () => {
    await service.receiveGoods('PO-2026-000045', fullReceipt, null);

    expect(tx.replenishmentOrderLine.update).toHaveBeenCalledWith({ where: { id: 21 }, data: { receivedQuantity: 200 } });
    expect(tx.replenishmentOrderLine.update).toHaveBeenCalledWith({ where: { id: 22 }, data: { receivedQuantity: 100 } });
    expect(tx.replenishmentOrder.update).toHaveBeenCalledWith({ where: { id: 2 }, data: { status: 'RECEIVED' } });
  });

  it('saves goods_received with the received lines for the control tower and sends it', async () => {
    const result = await service.receiveGoods('PO-2026-000045', fullReceipt, null);

    expect(savedData(tx.outboxMessage.create, 'goods_received')).toEqual([{
      po_number: 'PO-2026-000045',
      lines: [
        { line_number: 1, sku: 'SKU02LW', quantity: 200 },
        { line_number: 2, sku: 'SKU01SB', quantity: 100 },
      ],
      received_at: result.receivedAt.toISOString(),
    }]);
    expect(tx.outboxMessage.create.mock.calls[0][0].data.target).toBe('controltower');
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(result.controlTowerNotified).toBe(true);
    expect(tx.warehouseAlert.create).not.toHaveBeenCalled();
  });

  it('books a different quantity and saves a QUANTITY_MISMATCH alert', async () => {
    const result = await service.receiveGoods('PO-2026-000045', [
      { lineNumber: 1, sku: 'SKU02LW', quantity: 190 },
      { lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
    ], null);

    expect(tx.warehouseAlert.create).toHaveBeenCalledWith({
      data: {
        stockId: 3,
        alertType: 'QUANTITY_MISMATCH',
        severity: 'WARNING',
        message: 'PO-2026-000045: received 190 of SKU02LW, but 200 were ordered',
      },
    });
    expect(result.lines[0]).toMatchObject({ receivedQuantity: 190, quantityMismatch: true });
    expect(result.lines[1].quantityMismatch).toBe(false);
  });

  it('changes no stock for a line of which nothing arrived, and leaves it out of goods_received', async () => {
    await service.receiveGoods('PO-2026-000045', [
      { lineNumber: 1, sku: 'SKU02LW', quantity: 200 },
      { lineNumber: 2, sku: 'SKU01SB', quantity: 0 },
    ], null);

    expect(tx.inventory.update).toHaveBeenCalledTimes(1);
    expect(tx.stockMovement.create).toHaveBeenCalledTimes(1);
    expect(tx.replenishmentOrderLine.update).toHaveBeenCalledWith({ where: { id: 22 }, data: { receivedQuantity: 0 } });
    expect((savedData(tx.outboxMessage.create, 'goods_received')[0] as { lines: unknown }).lines)
      .toEqual([{ line_number: 1, sku: 'SKU02LW', quantity: 200 }]);
  });

  it('keeps the receipt, and goods_received in the outbox, when the control tower cannot be reached', async () => {
    deliver.mockImplementation(failsFor('fetch failed'));

    const result = await service.receiveGoods('PO-2026-000045', fullReceipt, null);

    expect(tx.replenishmentOrder.update).toHaveBeenCalled();
    expect(result).toMatchObject({ controlTowerNotified: false, controlTowerError: 'fetch failed' });
  });

  it('returns 404 NOT_FOUND for an unknown purchase order', async () => {
    tx.replenishmentOrder.findUnique.mockResolvedValue(null);

    await expect(service.receiveGoods('PO-2026-000999', fullReceipt, null)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('returns 409 DUPLICATE when the purchase order was already received', async () => {
    tx.replenishmentOrder.findUnique.mockResolvedValue({ ...order, status: 'RECEIVED' });

    const error = await service.receiveGoods('PO-2026-000045', fullReceipt, null).catch((e) => e);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 409, code: 'DUPLICATE', message: 'Purchase order PO-2026-000045 was already received' });
    expect(tx.inventory.update).not.toHaveBeenCalled();
    expect(tx.outboxMessage.create).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR when a line of the purchase order is missing', async () => {
    const error = await service.receiveGoods('PO-2026-000045', [fullReceipt[0]], null).catch((e) => e);

    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(error.message).toBe('Enter the received quantity of every line of PO-2026-000045 (missing: line 2)');
    expect(tx.inventory.update).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR for a line that is not on the purchase order', async () => {
    const error = await service.receiveGoods('PO-2026-000045', [...fullReceipt, { lineNumber: 3, sku: 'SKU03MP', quantity: 1 }], null)
      .catch((e) => e);

    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', message: 'PO-2026-000045 has no line 3' });
  });

  it('returns 400 VALIDATION_ERROR when the SKU does not match the line', async () => {
    const error = await service.receiveGoods('PO-2026-000045', [
      { lineNumber: 1, sku: 'SKU01SB', quantity: 200 },
      { lineNumber: 2, sku: 'SKU01SB', quantity: 100 },
    ], null).catch((e) => e);

    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', message: 'Line 1 of PO-2026-000045 is SKU02LW, not SKU01SB' });
  });
});

describe('getPurchaseOrders', () => {
  it('returns only the purchase orders that are not received yet when openOnly is true', async () => {
    tx.replenishmentOrder.findMany.mockResolvedValue([order]);

    await service.getPurchaseOrders(true);

    expect(tx.replenishmentOrder.findMany.mock.calls[0][0].where).toEqual({ status: { not: 'RECEIVED' } });
  });

  it('returns all purchase orders when openOnly is false', async () => {
    tx.replenishmentOrder.findMany.mockResolvedValue([]);

    await service.getPurchaseOrders(false);

    expect(tx.replenishmentOrder.findMany.mock.calls[0][0].where).toEqual({});
  });
});

describe('markArrived', () => {
  it('sets a purchase order that DHL delivered to ARRIVED', async () => {
    const result = await service.markArrived('PO-2026-000045');

    expect(tx.replenishmentOrder.update).toHaveBeenCalledWith({ where: { id: 2 }, data: { status: 'ARRIVED' } });
    expect(result.status).toBe('ARRIVED');
  });

  it('changes nothing when it already arrived (DHL may call twice)', async () => {
    tx.replenishmentOrder.findUnique.mockResolvedValue({ ...order, status: 'ARRIVED' });

    await service.markArrived('PO-2026-000045');

    expect(tx.replenishmentOrder.update).not.toHaveBeenCalled();
  });

  it('refuses a purchase order that was already received with 409 INVALID_STATUS', async () => {
    tx.replenishmentOrder.findUnique.mockResolvedValue({ ...order, status: 'RECEIVED' });

    await expect(service.markArrived('PO-2026-000045')).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
  });

  it('returns 404 NOT_FOUND for an unknown purchase order', async () => {
    tx.replenishmentOrder.findUnique.mockResolvedValue(null);

    await expect(service.markArrived('PO-2026-000999')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});

describe('createPurchaseOrder (S3-12)', () => {
  const tshirt = { id: 4, sku: 'SKU03MP', onProductList: true };
  const now = new Date('2026-12-16T20:00:00Z');

  beforeEach(() => {
    tx.inventory.findUnique.mockResolvedValue(tshirt);
    tx.replenishmentOrder.findFirst.mockResolvedValue({ poNumber: 'PO-2026-000046' });
    tx.replenishmentOrder.findUnique.mockResolvedValue({ poNumber: 'PO-2026-000047', status: 'SENT_TO_SUPPLIER', lines: [] });
  });

  it('saves the next purchase order as PENDING with one line, made by hand', async () => {
    await service.createPurchaseOrder('SKU03MP', 150, now);

    expect(tx.replenishmentOrder.findFirst).toHaveBeenCalledWith({
      where: { poNumber: { startsWith: 'PO-2026-' } },
      orderBy: { poNumber: 'desc' },
    });
    expect(tx.replenishmentOrder.create).toHaveBeenCalledWith({
      data: {
        poNumber: 'PO-2026-000047',
        triggerType: 'MANUAL_OVERRIDE',
        status: 'PENDING',
        lines: { create: [{ lineNumber: 1, stockId: 4, requestedQuantity: 150 }] },
      },
    });
  });

  it('adds the ordered quantity to the stock in Hong Kong', async () => {
    await service.createPurchaseOrder('SKU03MP', 150, now);

    expect(tx.inventory.update).toHaveBeenCalledWith({ where: { id: 4 }, data: { quantityHongKong: { increment: 150 } } });
  });

  it('saves create_purchase_order for Hong Kong in the outbox and sends it', async () => {
    const result = await service.createPurchaseOrder('SKU03MP', 150, now);

    expect(tx.outboxMessage.create.mock.calls[0][0].data.target).toBe('hongkong');
    expect(savedData(tx.outboxMessage.create, 'create_purchase_order')).toEqual([
      { po_number: 'PO-2026-000047', lines: [{ line_number: 1, sku: 'SKU03MP', quantity: 150 }] },
    ]);
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ hongKongNotified: true, order: { poNumber: 'PO-2026-000047', status: 'SENT_TO_SUPPLIER' } });
  });

  it('starts at PO-2026-000001 when there is no purchase order this year yet', async () => {
    tx.replenishmentOrder.findFirst.mockResolvedValue(null);

    await service.createPurchaseOrder('SKU03MP', 150, now);

    expect(tx.replenishmentOrder.create.mock.calls[0][0].data.poNumber).toBe('PO-2026-000001');
  });

  it('keeps the purchase order, and the message in the outbox, when Hong Kong cannot be reached', async () => {
    deliver.mockImplementation(failsFor('fetch failed'));
    tx.replenishmentOrder.findUnique.mockResolvedValue({ poNumber: 'PO-2026-000047', status: 'PENDING', lines: [] });

    const result = await service.createPurchaseOrder('SKU03MP', 150, now);

    expect(tx.replenishmentOrder.create).toHaveBeenCalled();
    expect(result).toMatchObject({ hongKongNotified: false, hongKongError: 'fetch failed', order: { status: 'PENDING' } });
  });

  it('returns 404 NOT_FOUND for a SKU that is not on the product list, and saves nothing', async () => {
    tx.inventory.findUnique.mockResolvedValue({ ...tshirt, onProductList: false });

    await expect(service.createPurchaseOrder('SKU03MP', 150, now)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(tx.replenishmentOrder.create).not.toHaveBeenCalled();
    expect(tx.outboxMessage.create).not.toHaveBeenCalled();
  });
});
