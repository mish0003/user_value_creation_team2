import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database, so the test needs no SQLite.
// $transaction runs the callback with the same fake "tx", like Prisma does with the real database.
const { tx } = vi.hoisted(() => ({
  tx: { inventory: { findUnique: vi.fn(), update: vi.fn() } },
}));
vi.mock('../src/lib/prisma.js', () => ({
  prisma: { ...tx, $transaction: vi.fn(async (callback: (t: typeof tx) => unknown) => callback(tx)) },
}));

import { ReorderSettingsService } from '../src/services/ReorderSettingsService.js';

const service = new ReorderSettingsService();

// T-shirts: reorder point 15, reorder quantity 50
const tShirt = { id: 4, sku: 'SKU03MP', reorderPoint: 15, reorderQuantity: 50, onProductList: true };

beforeEach(() => {
  vi.clearAllMocks();
  tx.inventory.findUnique.mockResolvedValue(tShirt);
});

describe('updateReorderSettings', () => {
  it('saves the new reorder point and reorder quantity', async () => {
    const result = await service.updateReorderSettings('SKU03MP', 20, 80);

    expect(tx.inventory.update).toHaveBeenCalledWith({ where: { id: 4 }, data: { reorderPoint: 20, reorderQuantity: 80 } });
    expect(result).toEqual({ stockId: 4, previousReorderPoint: 15, previousReorderQuantity: 50 });
  });

  it('returns 404 NOT_FOUND for an unknown SKU', async () => {
    tx.inventory.findUnique.mockResolvedValue(null);

    await expect(service.updateReorderSettings('SKU99XX', 20, 80)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(tx.inventory.update).not.toHaveBeenCalled();
  });

  it('returns 404 NOT_FOUND for a SKU that is not on the product list', async () => {
    tx.inventory.findUnique.mockResolvedValue({ ...tShirt, onProductList: false });

    await expect(service.updateReorderSettings('SKU03MP', 20, 80)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(tx.inventory.update).not.toHaveBeenCalled();
  });
});
