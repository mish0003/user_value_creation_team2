import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { isOnProductList } from '../lib/productList.js';

// What changed, so the route can run the low-stock check and answer
export interface ReorderSettingsResult {
  stockId: number;
  previousReorderPoint: number;
  previousReorderQuantity: number;
}

export class ReorderSettingsService {
  // New reorder point and reorder quantity for one SKU, set by a supervisor in the control tower (WH-07, US-WH-16).
  // The low-stock check (US-WH-07) and the nightly purchase orders (US-WH-08) read them from the database,
  // so they use the new values from their next run.
  async updateReorderSettings(sku: string, reorderPoint: number, reorderQuantity: number): Promise<ReorderSettingsResult> {
    return prisma.$transaction(async (tx) => {
      const product = await tx.inventory.findUnique({ where: { sku } });
      // Only SKUs on the client's fixed product list are managed, like everywhere else (WH-01)
      if (!product || !isOnProductList(product)) {
        throw new AppError(404, 'NOT_FOUND', `SKU ${sku} is not on the product list`);
      }

      await tx.inventory.update({ where: { id: product.id }, data: { reorderPoint, reorderQuantity } });
      return {
        stockId: product.id,
        previousReorderPoint: product.reorderPoint,
        previousReorderQuantity: product.reorderQuantity,
      };
    });
  }
}

export const reorderSettingsService = new ReorderSettingsService();
