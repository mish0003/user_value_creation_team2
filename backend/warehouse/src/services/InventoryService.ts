import { prisma } from '../lib/prisma.js';

export class InventoryService {
  // Returns every product in the warehouse, sorted by SKU, so the list is always in the same order
  async getProducts() {
    return prisma.inventory.findMany({
      orderBy: { sku: 'asc' },
    });
  }
}

export const inventoryService = new InventoryService();
