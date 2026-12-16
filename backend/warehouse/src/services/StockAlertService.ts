import { prisma } from '../lib/prisma.js';
import { calculateAvailableQuantity } from '../lib/stock.js';
import { decideLowStockAction, lowStockMessage, type LowStockAction } from '../lib/lowStock.js';
import { outboxEntry, outboxService } from './OutboxService.js';
import type { LowStockData, LowStockResolvedData } from './partnerClients.js';

// What happened for one SKU, so the caller and the tests can see it
export interface LowStockCheckResult {
  stockId: number;
  sku: string;
  action: LowStockAction;
  controlTowerNotified?: boolean; // only set when there is a message; false while the outbox still retries it
  controlTowerError?: string;
}

export interface LowStockCheckOptions {
  // true for warehouse actions (stock correction, reorder settings, goods receipt, return): while a SKU stays below
  // its reorder point, changed numbers are sent to the control tower again. False for web shop orders (once per drop).
  reportChanges?: boolean;
}

export class StockAlertService {
  // Low-stock check (WH-05, US-WH-07), run after every change that can lower or raise the available stock.
  // Deciding and saving the alert happen in one transaction, so two orders at the same moment open only one alert.
  // The message to the control tower is saved in the outbox in the same transaction (S3-13): low_stock when an
  // alert is opened or updated, low_stock_resolved when it is resolved. It is sent right after the transaction;
  // if the control tower cannot be reached, the outbox keeps sending it until it arrives.
  async checkLowStock(stockIds: number[], options: LowStockCheckOptions = {}): Promise<LowStockCheckResult[]> {
    const results: LowStockCheckResult[] = [];

    for (const stockId of new Set(stockIds)) {
      const decision = await prisma.$transaction(async (tx) => {
        const product = await tx.inventory.findUnique({ where: { id: stockId } });
        if (!product) return null;

        const available = calculateAvailableQuantity(product.quantityOnHand, product.quantityReserved);
        const message = lowStockMessage(product.sku, available, product.reorderPoint);
        const openAlert = await tx.warehouseAlert.findFirst({
          where: { stockId, alertType: 'LOW_STOCK', isResolved: false },
        });
        // The alert's message holds the numbers last reported, so a different message means they changed
        const changedSinceReported = options.reportChanges === true && openAlert !== null && openAlert.message !== message;
        const action = decideLowStockAction(available, product.reorderPoint, openAlert !== null, changedSinceReported);

        if (action === 'open_alert') {
          await tx.warehouseAlert.create({
            data: { stockId, alertType: 'LOW_STOCK', severity: 'WARNING', message },
          });
        } else if (action === 'update_alert') {
          await tx.warehouseAlert.updateMany({
            where: { stockId, alertType: 'LOW_STOCK', isResolved: false },
            data: { message },
          });
        } else if (action === 'resolve_alert') {
          await tx.warehouseAlert.updateMany({
            where: { stockId, alertType: 'LOW_STOCK', isResolved: false },
            data: { isResolved: true },
          });
        }

        let outgoing = null;
        if (action === 'resolve_alert') {
          const data: LowStockResolvedData = { sku: product.sku, available_quantity: available, reorder_point: product.reorderPoint };
          outgoing = await tx.outboxMessage.create({ data: outboxEntry('controltower', 'low_stock_resolved', data) });
        } else if (action !== 'none') {
          const data: LowStockData = {
            sku: product.sku,
            available_quantity: available,
            reorder_point: product.reorderPoint,
            reorder_quantity: product.reorderQuantity,
          };
          outgoing = await tx.outboxMessage.create({ data: outboxEntry('controltower', 'low_stock', data) });
        }

        return { product, action, outgoing };
      });

      if (!decision) continue;
      const { product, action, outgoing } = decision;
      const result: LowStockCheckResult = { stockId, sku: product.sku, action };

      if (outgoing) {
        const [delivery] = await outboxService.deliver([outgoing]);
        result.controlTowerNotified = delivery.delivered;
        if (!delivery.delivered) result.controlTowerError = delivery.error ?? 'unknown error';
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
