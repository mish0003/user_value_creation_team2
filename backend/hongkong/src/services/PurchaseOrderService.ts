import { prisma } from '../lib/prisma.js';

// Lines in line order and shipments newest first, so the latest ETA is shipments[0]
const purchaseOrderInclude = {
  lines: { orderBy: { lineNumber: 'asc' as const } },
  shipments: { orderBy: { dispatchedAt: 'desc' as const } },
};

export class PurchaseOrderService {
  // All purchase orders for the supplier's list (HK-03), newest first
  async getPurchaseOrders() {
    return prisma.purchaseOrder.findMany({
      include: purchaseOrderInclude,
      orderBy: { receivedAt: 'desc' },
    });
  }

  // One purchase order by its po_number (HK-08), or null if it does not exist
  async getPurchaseOrder(poNumber: string) {
    return prisma.purchaseOrder.findUnique({
      where: { poNumber },
      include: purchaseOrderInclude,
    });
  }
}
