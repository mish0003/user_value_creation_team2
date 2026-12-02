import { prisma } from '../lib/prisma.js';
import { calculateAvailableQuantity } from '../lib/stock.js';
import { decideLowStockAction, lowStockMessage, type LowStockAction } from '../lib/lowStock.js';
import { sendLowStockEvent } from './partnerClients.js';

// What happened for one SKU, so the caller and the tests can see it
export interface LowStockCheckResult {
  stockId: number;
  sku: string;
  action: LowStockAction;
  controlTowerNotified?: boolean; // only set when an alert was opened
  controlTowerError?: string;
}

export class StockAlertService {
  // Low-stock check (WH-05, US-WH-07), run after every change that can lower or raise the available stock.
  // Deciding and saving the alert happen in one transaction, so two orders at the same moment open only one alert.
  // The low_stock message is sent after the transaction. If the control tower cannot be reached, the alert stays
  // open (the drop is recorded) and the error is logged; the message is not sent again for this drop.
  async checkLowStock(stockIds: number[]): Promise<LowStockCheckResult[]> {
    const results: LowStockCheckResult[] = [];

    for (const stockId of new Set(stockIds)) {
      const decision = await prisma.$transaction(async (tx) => {
        const product = await tx.inventory.findUnique({ where: { id: stockId } });
        if (!product) return null;

        const available = calculateAvailableQuantity(product.quantityOnHand, product.quantityReserved);
        const openAlert = await tx.warehouseAlert.findFirst({
          where: { stockId, alertType: 'LOW_STOCK', isResolved: false },
        });
        const action = decideLowStockAction(available, product.reorderPoint, openAlert !== null);

        if (action === 'open_alert') {
          await tx.warehouseAlert.create({
            data: {
              stockId,
              alertType: 'LOW_STOCK',
              severity: 'WARNING',
              message: lowStockMessage(product.sku, available, product.reorderPoint),
            },
          });
        } else if (action === 'resolve_alert') {
          await tx.warehouseAlert.updateMany({
            where: { stockId, alertType: 'LOW_STOCK', isResolved: false },
            data: { isResolved: true },
          });
        }

        return { product, available, action };
      });

      if (!decision) continue;
      const { product, available, action } = decision;
      const result: LowStockCheckResult = { stockId, sku: product.sku, action };

      if (action === 'open_alert') {
        try {
          await sendLowStockEvent({
            sku: product.sku,
            available_quantity: available,
            reorder_point: product.reorderPoint,
            reorder_quantity: product.reorderQuantity,
          });
          result.controlTowerNotified = true;
        } catch (error) {
          result.controlTowerNotified = false;
          result.controlTowerError = error instanceof Error ? error.message : 'unknown error';
          console.error(`[warehouse] low_stock for ${product.sku} not delivered: ${result.controlTowerError}`);
        }
      }
      results.push(result);
    }
    return results;
  }

  // Alerts for the warehouse page, newest first; only the open ones when openOnly is true
  async getAlerts(openOnly: boolean) {
    return prisma.warehouseAlert.findMany({
      where: openOnly ? { isResolved: false } : {},
      include: { stock: { select: { sku: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }
}

export const stockAlertService = new StockAlertService();
