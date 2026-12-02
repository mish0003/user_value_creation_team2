import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { isOnProductList } from '../lib/productList.js';
import { belowReservedMessage, canCorrectTo, correctionChange } from '../lib/stockCorrection.js';

// What the correction changed, so the route can run the low-stock check and answer
export interface StockCorrectionResult {
  stockId: number;
  previousQuantityOnHand: number;
  quantityOnHand: number;
  quantityChange: number;
}

export class StockCorrectionService {
  // Stock correction (WH-16, US-WH-15): sets the quantity on hand in Middelburg to the counted quantity.
  // In one transaction: the new quantity is saved and an ADJUSTMENT stock movement explains the difference
  // (warehouse ERD: every change to quantity_on_hand has a movement). The low-stock check runs after this.
  async correctStock(sku: string, quantityOnHand: number, operatorId: string | null): Promise<StockCorrectionResult> {
    return prisma.$transaction(async (tx) => {
      const product = await tx.inventory.findUnique({ where: { sku } });
      // Only SKUs on the client's fixed product list are checked, like the availability check (WH-01)
      if (!product || !isOnProductList(product)) {
        throw new AppError(404, 'NOT_FOUND', `SKU ${sku} is not on the product list`);
      }
      if (!canCorrectTo(quantityOnHand, product.quantityReserved)) {
        throw new AppError(409, 'INSUFFICIENT_STOCK', belowReservedMessage(sku, quantityOnHand, product.quantityReserved));
      }

      const quantityChange = correctionChange(product.quantityOnHand, quantityOnHand);
      // Same quantity as before: nothing changes, so no movement is written
      if (quantityChange !== 0) {
        await tx.inventory.update({ where: { id: product.id }, data: { quantityOnHand } });
        await tx.stockMovement.create({
          data: { stockId: product.id, movementType: 'ADJUSTMENT', quantityChange, operatorId },
        });
      }

      return { stockId: product.id, previousQuantityOnHand: product.quantityOnHand, quantityOnHand, quantityChange };
    });
  }
}

export const stockCorrectionService = new StockCorrectionService();
