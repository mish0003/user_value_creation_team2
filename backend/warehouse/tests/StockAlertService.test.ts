import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake outbox, so the test needs no SQLite and no network.
// $transaction runs the callback with the same fake "tx", like Prisma does with the real database.
const { tx, deliver } = vi.hoisted(() => ({
  tx: {
    inventory: { findUnique: vi.fn() },
    warehouseAlert: { findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn() },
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

import { StockAlertService } from '../src/services/StockAlertService.js';
import { deliversAll, failsFor, savedData, savesOutboxRows } from './fakeOutbox.js';

const service = new StockAlertService();

// Mugs: reorder point 20, reorder quantity 200
const mug = { id: 3, sku: 'SKU02LW', quantityOnHand: 40, quantityReserved: 21, reorderPoint: 20, reorderQuantity: 200 };

beforeEach(() => {
  vi.clearAllMocks();
  tx.inventory.findUnique.mockResolvedValue(mug); // 40 − 21 = 19 available, below 20
  tx.warehouseAlert.findFirst.mockResolvedValue(null);
  tx.outboxMessage.create.mockImplementation(savesOutboxRows());
  deliver.mockImplementation(deliversAll());
});

describe('checkLowStock', () => {
  it('opens a LOW_STOCK alert and sends low_stock with the SKU, available stock and reorder point', async () => {
    const [result] = await service.checkLowStock([mug.id]);

    expect(tx.warehouseAlert.create).toHaveBeenCalledWith({
      data: {
        stockId: mug.id,
        alertType: 'LOW_STOCK',
        severity: 'WARNING',
        message: 'Available stock of SKU02LW (19) is below its reorder point (20)',
      },
    });
    expect(savedData(tx.outboxMessage.create, 'low_stock')).toEqual([{
      sku: 'SKU02LW', available_quantity: 19, reorder_point: 20, reorder_quantity: 200,
    }]);
    expect(tx.outboxMessage.create.mock.calls[0][0].data.target).toBe('controltower');
    expect(deliver).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ stockId: mug.id, sku: 'SKU02LW', action: 'open_alert', controlTowerNotified: true });
  });

  // "Sent once per drop below the reorder point, not after every order"
  it('sends nothing when an alert for this drop is already open', async () => {
    tx.warehouseAlert.findFirst.mockResolvedValue({ id: 7 });

    const [result] = await service.checkLowStock([mug.id]);

    expect(result.action).toBe('none');
    expect(tx.warehouseAlert.create).not.toHaveBeenCalled();
    expect(tx.outboxMessage.create).not.toHaveBeenCalled();
  });

  it('resolves the open alert when the stock is back at or above the reorder point', async () => {
    tx.inventory.findUnique.mockResolvedValue({ ...mug, quantityReserved: 2 }); // 38 available
    tx.warehouseAlert.findFirst.mockResolvedValue({ id: 7 });

    const [result] = await service.checkLowStock([mug.id]);

    expect(result.action).toBe('resolve_alert');
    expect(tx.warehouseAlert.updateMany).toHaveBeenCalledWith({
      where: { stockId: mug.id, alertType: 'LOW_STOCK', isResolved: false },
      data: { isResolved: true },
    });
    expect(savedData(tx.outboxMessage.create, 'low_stock')).toEqual([]);
  });

  it('does nothing above the reorder point without an alert', async () => {
    tx.inventory.findUnique.mockResolvedValue({ ...mug, quantityReserved: 2 });

    const [result] = await service.checkLowStock([mug.id]);

    expect(result.action).toBe('none');
    expect(tx.warehouseAlert.create).not.toHaveBeenCalled();
  });

  // The drop is recorded even when the control tower is down, so it is not reported again for every order
  it('keeps the alert open, and low_stock in the outbox, when the control tower cannot be reached', async () => {
    deliver.mockImplementation(failsFor('fetch failed'));

    const [result] = await service.checkLowStock([mug.id]);

    expect(tx.warehouseAlert.create).toHaveBeenCalled();
    expect(result).toMatchObject({ action: 'open_alert', controlTowerNotified: false, controlTowerError: 'fetch failed' });
  });

  it('checks each SKU once, even when an order has several lines of the same SKU', async () => {
    await service.checkLowStock([mug.id, mug.id]);

    expect(tx.inventory.findUnique).toHaveBeenCalledTimes(1);
    expect(savedData(tx.outboxMessage.create, 'low_stock')).toHaveLength(1);
  });

  it('skips a SKU that no longer exists', async () => {
    tx.inventory.findUnique.mockResolvedValue(null);

    expect(await service.checkLowStock([99])).toEqual([]);
  });
});

describe('checkLowStock: keeping the control tower in step', () => {
  const reported = 'Available stock of SKU02LW (19) is below its reorder point (20)';

  it('sends low_stock_resolved when the stock is back at or above the reorder point', async () => {
    tx.inventory.findUnique.mockResolvedValue({ ...mug, quantityReserved: 2 }); // 38 available
    tx.warehouseAlert.findFirst.mockResolvedValue({ id: 7, message: reported });

    const [result] = await service.checkLowStock([mug.id]);

    expect(savedData(tx.outboxMessage.create, 'low_stock_resolved')).toEqual([{ sku: 'SKU02LW', available_quantity: 38, reorder_point: 20 }]);
    expect(result).toMatchObject({ action: 'resolve_alert', controlTowerNotified: true });
  });

  it('updates the alert and sends low_stock again when a warehouse action changed the numbers', async () => {
    tx.inventory.findUnique.mockResolvedValue({ ...mug, quantityOnHand: 10, quantityReserved: 0 }); // 10 available
    tx.warehouseAlert.findFirst.mockResolvedValue({ id: 7, message: reported });

    const [result] = await service.checkLowStock([mug.id], { reportChanges: true });

    expect(tx.warehouseAlert.updateMany).toHaveBeenCalledWith({
      where: { stockId: mug.id, alertType: 'LOW_STOCK', isResolved: false },
      data: { message: 'Available stock of SKU02LW (10) is below its reorder point (20)' },
    });
    expect(savedData(tx.outboxMessage.create, 'low_stock')).toEqual([{ sku: 'SKU02LW', available_quantity: 10, reorder_point: 20, reorder_quantity: 200 }]);
    expect(result.action).toBe('update_alert');
  });

  it('sends nothing again when a warehouse action left the numbers the same', async () => {
    tx.warehouseAlert.findFirst.mockResolvedValue({ id: 7, message: reported }); // still 19 of 20

    const [result] = await service.checkLowStock([mug.id], { reportChanges: true });

    expect(result.action).toBe('none');
    expect(tx.outboxMessage.create).not.toHaveBeenCalled();
  });

  // US-WH-07: "sent once per drop, not after every order"
  it('sends nothing again after a web shop order, even when the numbers changed', async () => {
    tx.inventory.findUnique.mockResolvedValue({ ...mug, quantityOnHand: 10, quantityReserved: 0 });
    tx.warehouseAlert.findFirst.mockResolvedValue({ id: 7, message: reported });

    const [result] = await service.checkLowStock([mug.id]);

    expect(result.action).toBe('none');
    expect(tx.outboxMessage.create).not.toHaveBeenCalled();
  });

  it('keeps the alert resolved, and low_stock_resolved in the outbox, when it cannot be delivered', async () => {
    tx.inventory.findUnique.mockResolvedValue({ ...mug, quantityReserved: 2 });
    tx.warehouseAlert.findFirst.mockResolvedValue({ id: 7, message: reported });
    deliver.mockImplementation(failsFor('fetch failed'));

    const [result] = await service.checkLowStock([mug.id]);

    expect(tx.warehouseAlert.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { isResolved: true } }));
    expect(result).toMatchObject({ action: 'resolve_alert', controlTowerNotified: false, controlTowerError: 'fetch failed' });
  });
});
