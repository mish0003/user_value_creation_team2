import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database, so the test needs no SQLite.
// $transaction runs the callback with the same fake "tx", like Prisma does with the real database.
const { tx } = vi.hoisted(() => ({
  tx: {
    inventory: { findUnique: vi.fn(), update: vi.fn() },
    stockMovement: { create: vi.fn() },
  },
}));
vi.mock('../src/lib/prisma.js', () => ({
  prisma: { ...tx, $transaction: vi.fn(async (callback: (t: typeof tx) => unknown) => callback(tx)) },
}));

import { StockCorrectionService } from '../src/services/StockCorrectionService.js';
import { AppError } from '../src/lib/errors.js';

const service = new StockCorrectionService();

// Stuffed animals: 30 on hand, 2 reserved, reorder point 10
const animal = { id: 1, sku: 'SKU01SB', quantityOnHand: 30, quantityReserved: 2, reorderPoint: 10, onProductList: true };

beforeEach(() => {
  vi.clearAllMocks();
  tx.inventory.findUnique.mockResolvedValue(animal);
});

describe('correctStock', () => {
  it('saves the corrected quantity on hand and an ADJUSTMENT movement with the difference', async () => {
    const result = await service.correctStock('SKU01SB', 8, 'Jan de Vries');

    expect(tx.inventory.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { quantityOnHand: 8 } });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: { stockId: 1, movementType: 'ADJUSTMENT', quantityChange: -22, operatorId: 'Jan de Vries' },
    });
    expect(result).toEqual({ stockId: 1, previousQuantityOnHand: 30, quantityOnHand: 8, quantityChange: -22 });
  });

  it('saves no operator when no name was typed', async () => {
    await service.correctStock('SKU01SB', 40, null);

    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: { stockId: 1, movementType: 'ADJUSTMENT', quantityChange: 10, operatorId: null },
    });
  });

  it('changes nothing and writes no movement when the quantity stays the same', async () => {
    const result = await service.correctStock('SKU01SB', 30, null);

    expect(tx.inventory.update).not.toHaveBeenCalled();
    expect(tx.stockMovement.create).not.toHaveBeenCalled();
    expect(result.quantityChange).toBe(0);
  });

  it('refuses a quantity below the reserved stock with 409 INSUFFICIENT_STOCK', async () => {
    const error = await service.correctStock('SKU01SB', 1, null).catch((e) => e);

    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ status: 409, code: 'INSUFFICIENT_STOCK' });
    expect(error.message).toBe('SKU01SB cannot be corrected to 1: 2 are reserved for orders');
    expect(tx.inventory.update).not.toHaveBeenCalled();
  });

  it('returns 404 NOT_FOUND for an unknown SKU', async () => {
    tx.inventory.findUnique.mockResolvedValue(null);

    await expect(service.correctStock('SKU99XX', 5, null)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });

  it('returns 404 NOT_FOUND for a SKU that is not on the product list', async () => {
    tx.inventory.findUnique.mockResolvedValue({ ...animal, onProductList: false });

    await expect(service.correctStock('SKU01SB', 5, null)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(tx.inventory.update).not.toHaveBeenCalled();
  });
});
