import { prisma } from '../lib/prisma.js';

export class InventoryService {
  // Returns every product in the warehouse, sorted by SKU, so the list is always in the same order.
  // Each product comes with its open low-stock alert, if there is one (US-WH-07).
  async getProducts() {
    return prisma.inventory.findMany({
      orderBy: { sku: 'asc' },
      include: { alerts: { where: { alertType: 'LOW_STOCK', isResolved: false }, select: { id: true } } },
    });
  }

  // Returns one product with its open low-stock alert, or null when the SKU does not exist.
  // Used to answer a stock correction with the same row as the stock overview (US-WH-15).
  async getStockBySku(sku: string) {
    return prisma.inventory.findUnique({
      where: { sku },
      include: { alerts: { where: { alertType: 'LOW_STOCK', isResolved: false }, select: { id: true } } },
    });
  }

  // Returns one product, or null when the SKU does not exist
  async getProductBySku(sku: string) {
    return prisma.inventory.findUnique({
      where: { sku },
    });
  }
}

export const inventoryService = new InventoryService();
