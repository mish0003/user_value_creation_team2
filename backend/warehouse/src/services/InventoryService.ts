import { prisma } from '../lib/prisma.js';

export class InventoryService {
  // Returns every product in the warehouse, sorted by SKU, so the list is always in the same order
  async getProducts() {
    return prisma.inventory.findMany({
      orderBy: { sku: 'asc' },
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
