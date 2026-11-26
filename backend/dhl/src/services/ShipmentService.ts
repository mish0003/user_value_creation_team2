import { prisma } from '../lib/prisma.js';

export class ShipmentService {
  async getShipments(orderNumber?: string) {
    return prisma.shipment.findMany({
      where: orderNumber ? { orderNumber } : undefined,
      orderBy: { id: 'asc' },
    });
  }
}
