import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { isQuantityMismatch, quantityMismatchMessage, receiptSources } from '../lib/goodsReceipt.js';
import { sendGoodsReceivedEvent } from './partnerClients.js';

// One received line as the warehouse user entered it on the page
export interface ReceivedLineInput {
  lineNumber: number;
  sku: string;
  quantity: number; // 0 when nothing of this line arrived
}

// One line of the registered receipt
export interface ReceivedLine {
  lineNumber: number;
  sku: string;
  stockId: number;
  requestedQuantity: number;
  receivedQuantity: number;
  quantityMismatch: boolean;
}

// What the goods receipt did, so the route can answer and run the low-stock check
export interface GoodsReceiptResult {
  poNumber: string;
  receivedAt: Date;
  lines: ReceivedLine[];
  controlTowerNotified: boolean;
  controlTowerError?: string;
}

// The purchase order with its lines and their SKU, as the page needs it
const withLines = {
  lines: { orderBy: { lineNumber: 'asc' as const }, include: { stock: { select: { sku: true } } } },
};

export class PurchaseOrderService {
  // Purchase orders to Hong Kong, newest first; only the ones not received yet when openOnly is true
  async getPurchaseOrders(openOnly: boolean) {
    return prisma.replenishmentOrder.findMany({
      where: openOnly ? { status: { not: 'RECEIVED' } } : {},
      include: withLines,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
  }

  // DHL delivered the purchase order's shipment at the warehouse (leg hk_to_warehouse): the goods are here and
  // waiting for the goods receipt. Sets the status to ARRIVED. Calling it twice changes nothing (DHL may retry).
  // A purchase order that was already received cannot arrive again (409 INVALID_STATUS).
  async markArrived(poNumber: string) {
    return prisma.$transaction(async (tx) => {
      const order = await tx.replenishmentOrder.findUnique({ where: { poNumber }, include: withLines });
      if (!order) {
        throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
      }
      if (order.status === 'RECEIVED') {
        throw new AppError(409, 'INVALID_STATUS', `Purchase order ${poNumber} was already received`);
      }
      if (order.status === 'ARRIVED') return order;
      await tx.replenishmentOrder.update({ where: { id: order.id }, data: { status: 'ARRIVED' } });
      return { ...order, status: 'ARRIVED' };
    });
  }

  // Goods receipt from Hong Kong (WH-08, US-WH-09):
  // 1. In one transaction, per line: quantity_on_hand goes up by the received quantity, the same amount comes off
  //    in transit (then Hong Kong), a RECEIPT movement is written and received_quantity is filled.
  //    A quantity that differs from the order is still booked, with a QUANTITY_MISMATCH alert (warehouse ERD).
  //    The purchase order becomes RECEIVED, so it cannot be received twice.
  // 2. Then the control tower gets goods_received. When it cannot be reached, the receipt stays registered.
  async receiveGoods(poNumber: string, lines: ReceivedLineInput[], operatorId: string | null): Promise<GoodsReceiptResult> {
    const receivedAt = new Date();

    const receivedLines = await prisma.$transaction(async (tx) => {
      const order = await tx.replenishmentOrder.findUnique({ where: { poNumber }, include: withLines });
      if (!order) {
        throw new AppError(404, 'NOT_FOUND', `Purchase order ${poNumber} does not exist`);
      }
      if (order.status === 'RECEIVED') {
        throw new AppError(409, 'DUPLICATE', `Purchase order ${poNumber} was already received`);
      }

      // Every line of the purchase order needs a received quantity (0 when nothing arrived), for the right SKU
      for (const input of lines) {
        const line = order.lines.find((l) => l.lineNumber === input.lineNumber);
        if (!line) {
          throw new AppError(400, 'VALIDATION_ERROR', `${poNumber} has no line ${input.lineNumber}`);
        }
        if (line.stock.sku !== input.sku) {
          throw new AppError(400, 'VALIDATION_ERROR', `Line ${input.lineNumber} of ${poNumber} is ${line.stock.sku}, not ${input.sku}`);
        }
      }
      const missing = order.lines.filter((l) => !lines.some((input) => input.lineNumber === l.lineNumber));
      if (missing.length > 0) {
        const numbers = missing.map((l) => l.lineNumber).join(', ');
        throw new AppError(400, 'VALIDATION_ERROR', `Enter the received quantity of every line of ${poNumber} (missing: line ${numbers})`);
      }

      const result: ReceivedLine[] = [];
      for (const line of order.lines) {
        const receivedQuantity = lines.find((input) => input.lineNumber === line.lineNumber)!.quantity;

        if (receivedQuantity > 0) {
          const product = await tx.inventory.findUnique({ where: { id: line.stockId } });
          const { fromInTransit, fromHongKong } = receiptSources(
            receivedQuantity, product?.quantityInTransit ?? 0, product?.quantityHongKong ?? 0,
          );
          await tx.inventory.update({
            where: { id: line.stockId },
            data: {
              quantityOnHand: { increment: receivedQuantity },
              quantityInTransit: { decrement: fromInTransit },
              quantityHongKong: { decrement: fromHongKong },
            },
          });
          await tx.stockMovement.create({
            data: {
              stockId: line.stockId,
              replenishmentId: order.id,
              movementType: 'RECEIPT',
              quantityChange: receivedQuantity,
              operatorId,
            },
          });
        }

        await tx.replenishmentOrderLine.update({ where: { id: line.id }, data: { receivedQuantity } });

        const mismatch = isQuantityMismatch(line.requestedQuantity, receivedQuantity);
        if (mismatch) {
          await tx.warehouseAlert.create({
            data: {
              stockId: line.stockId,
              alertType: 'QUANTITY_MISMATCH',
              severity: 'WARNING',
              message: quantityMismatchMessage(poNumber, line.stock.sku, line.requestedQuantity, receivedQuantity),
            },
          });
        }

        result.push({
          lineNumber: line.lineNumber,
          sku: line.stock.sku,
          stockId: line.stockId,
          requestedQuantity: line.requestedQuantity,
          receivedQuantity,
          quantityMismatch: mismatch,
        });
      }

      await tx.replenishmentOrder.update({ where: { id: order.id }, data: { status: 'RECEIVED' } });
      return result;
    });

    // The control tower only gets the lines that arrived (its quantity must be 1 or more)
    const result: GoodsReceiptResult = { poNumber, receivedAt, lines: receivedLines, controlTowerNotified: true };
    try {
      await sendGoodsReceivedEvent({
        po_number: poNumber,
        lines: receivedLines
          .filter((line) => line.receivedQuantity > 0)
          .map((line) => ({ line_number: line.lineNumber, sku: line.sku, quantity: line.receivedQuantity })),
        received_at: receivedAt.toISOString(),
      });
    } catch (error) {
      result.controlTowerNotified = false;
      result.controlTowerError = error instanceof Error ? error.message : 'unknown error';
      console.error(`[warehouse] goods_received for ${poNumber} not delivered: ${result.controlTowerError}`);
    }
    return result;
  }
}

export const purchaseOrderService = new PurchaseOrderService();
