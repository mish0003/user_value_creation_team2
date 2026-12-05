import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database, so the test needs no SQLite.
// $transaction runs the callback with the same fake "tx", like Prisma does with the real database.
const { tx } = vi.hoisted(() => ({
  tx: {
    reservation: { findMany: vi.fn() },
    warehouseReturn: { create: vi.fn() },
    inventory: { update: vi.fn() },
    stockMovement: { create: vi.fn() },
  },
}));
vi.mock('../src/lib/prisma.js', () => ({
  prisma: { ...tx, $transaction: vi.fn(async (callback: (t: typeof tx) => unknown) => callback(tx)) },
}));

import { ReturnService } from '../src/services/ReturnService.js';
import { AppError } from '../src/lib/errors.js';

const service = new ReturnService();

// ORD-2026-000102 from the seed: line 1 = 5 mugs shipped (1 already returned), line 2 = 1 mug shipped
const lines = [
  { id: 2, lineNumber: 1, stockId: 3, quantity: 5, status: 'picked', stock: { sku: 'SKU02LW' }, returns: [{ quantity: 1 }] },
  { id: 3, lineNumber: 2, stockId: 3, quantity: 1, status: 'picked', stock: { sku: 'SKU02LW' }, returns: [] },
];

beforeEach(() => {
  vi.clearAllMocks();
  tx.reservation.findMany.mockResolvedValue(lines);
});

describe('registerReturns', () => {
  it('puts a sellable product back into the stock with a RETURN movement', async () => {
    const result = await service.registerReturns('ORD-2026-000102', [{ lineNumber: 1, quantity: 2, condition: 'SELLABLE' }], 'Jan de Vries');

    expect(tx.warehouseReturn.create).toHaveBeenCalledWith({
      data: { reservationId: 2, quantity: 2, condition: 'SELLABLE', operatorId: 'Jan de Vries' },
    });
    expect(tx.inventory.update).toHaveBeenCalledWith({ where: { id: 3 }, data: { quantityOnHand: { increment: 2 } } });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: { stockId: 3, movementType: 'RETURN', quantityChange: 2, orderNumber: 'ORD-2026-000102', operatorId: 'Jan de Vries' },
    });
    expect(result).toEqual([{ lineNumber: 1, sku: 'SKU02LW', stockId: 3, quantity: 2, condition: 'SELLABLE' }]);
  });

  it('records a written-off product without changing the stock', async () => {
    await service.registerReturns('ORD-2026-000102', [{ lineNumber: 2, quantity: 1, condition: 'WRITTEN_OFF' }], null);

    expect(tx.warehouseReturn.create).toHaveBeenCalledWith({
      data: { reservationId: 3, quantity: 1, condition: 'WRITTEN_OFF', operatorId: null },
    });
    expect(tx.inventory.update).not.toHaveBeenCalled();
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
  });

  it('registers a sellable and a written-off product of the same line', async () => {
    await service.registerReturns('ORD-2026-000102', [
      { lineNumber: 1, quantity: 3, condition: 'SELLABLE' },
      { lineNumber: 1, quantity: 1, condition: 'WRITTEN_OFF' },
    ], null);

    expect(tx.warehouseReturn.create).toHaveBeenCalledTimes(2);
    expect(tx.inventory.update).toHaveBeenCalledTimes(1);
  });

  it('refuses more than can still come back, counting earlier returns, and registers nothing', async () => {
    const error = await service.registerReturns('ORD-2026-000102', [
      { lineNumber: 1, quantity: 3, condition: 'SELLABLE' },
      { lineNumber: 1, quantity: 2, condition: 'WRITTEN_OFF' },
    ], null).catch((e) => e);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', message: 'Line 1 of ORD-2026-000102 (SKU02LW): only 4 can still be returned' });
    expect(tx.warehouseReturn.create).not.toHaveBeenCalled();
  });

  it('refuses a line that was never shipped with 409 INVALID_STATUS', async () => {
    tx.reservation.findMany.mockResolvedValue([{ ...lines[0], status: 'reserved', returns: [] }]);

    await expect(service.registerReturns('ORD-2026-000102', [{ lineNumber: 1, quantity: 1, condition: 'SELLABLE' }], null))
      .rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS', message: 'Line 1 of ORD-2026-000102 was never shipped (reserved)' });
  });

  it('refuses a line that is not on the order', async () => {
    await expect(service.registerReturns('ORD-2026-000102', [{ lineNumber: 3, quantity: 1, condition: 'SELLABLE' }], null))
      .rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR', message: 'ORD-2026-000102 has no line 3' });
  });

  it('returns 404 NOT_FOUND for an order without reservations', async () => {
    tx.reservation.findMany.mockResolvedValue([]);

    await expect(service.registerReturns('ORD-2026-000999', [{ lineNumber: 1, quantity: 1, condition: 'SELLABLE' }], null))
      .rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});

describe('getOrderReturns', () => {
  it('returns the lines of the order with their returns', async () => {
    expect(await service.getOrderReturns('ORD-2026-000102')).toEqual(lines);
  });

  it('returns 404 NOT_FOUND for an order without reservations', async () => {
    tx.reservation.findMany.mockResolvedValue([]);

    await expect(service.getOrderReturns('ORD-2026-000999')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});
