import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import {
  canBeReturned,
  returnableQuantity,
  stockChangeForReturn,
  tooManyReturnedMessage,
  type ReturnCondition,
} from '../lib/returns.js';

// One returned product as the warehouse user entered it on the page
export interface ReturnInput {
  lineNumber: number;
  quantity: number;
  condition: ReturnCondition;
}

// One registered return, so the route can answer and run the low-stock check
export interface RegisteredReturn {
  lineNumber: number;
  sku: string;
  stockId: number;
  quantity: number;
  condition: ReturnCondition;
}

// The order's lines with their SKU and what already came back
const withSkuAndReturns = {
  stock: { select: { sku: true } },
  returns: { select: { quantity: true } },
};

export class ReturnService {
  // The lines of an order with how many were shipped, returned and can still come back (US-WH-11)
  async getOrderReturns(orderNumber: string) {
    const lines = await prisma.reservation.findMany({
      where: { orderNumber },
      include: withSkuAndReturns,
      orderBy: { lineNumber: 'asc' },
    });
    if (lines.length === 0) {
      throw new AppError(404, 'NOT_FOUND', `Order ${orderNumber} has no reservations`);
    }
    return lines;
  }

  // Register returned products (WH-11, US-WH-11). In one transaction, per returned product:
  // a WarehouseReturn row is saved; a SELLABLE one also raises quantity_on_hand (and so the available stock)
  // with a RETURN stock movement. A WRITTEN_OFF one changes no stock: it already left the warehouse when it was picked.
  // Only shipped (picked) lines can come back, and never more than was shipped.
  async registerReturns(orderNumber: string, inputs: ReturnInput[], operatorId: string | null): Promise<RegisteredReturn[]> {
    return prisma.$transaction(async (tx) => {
      const lines = await tx.reservation.findMany({ where: { orderNumber }, include: withSkuAndReturns });
      if (lines.length === 0) {
        throw new AppError(404, 'NOT_FOUND', `Order ${orderNumber} has no reservations`);
      }

      // Check everything first, so a wrong line registers nothing at all
      for (const lineNumber of new Set(inputs.map((input) => input.lineNumber))) {
        const line = lines.find((l) => l.lineNumber === lineNumber);
        if (!line) {
          throw new AppError(400, 'VALIDATION_ERROR', `${orderNumber} has no line ${lineNumber}`);
        }
        if (!canBeReturned(line.status)) {
          throw new AppError(409, 'INVALID_STATUS', `Line ${lineNumber} of ${orderNumber} was never shipped (${line.status})`);
        }
        const alreadyReturned = line.returns.reduce((sum, r) => sum + r.quantity, 0);
        const returnable = returnableQuantity(line.quantity, alreadyReturned);
        const returningNow = inputs.filter((i) => i.lineNumber === lineNumber).reduce((sum, i) => sum + i.quantity, 0);
        if (returningNow > returnable) {
          throw new AppError(400, 'VALIDATION_ERROR', tooManyReturnedMessage(orderNumber, lineNumber, line.stock.sku, returnable));
        }
      }

      const registered: RegisteredReturn[] = [];
      for (const input of inputs) {
        const line = lines.find((l) => l.lineNumber === input.lineNumber)!;
        await tx.warehouseReturn.create({
          data: { reservationId: line.id, quantity: input.quantity, condition: input.condition, operatorId },
        });

        const stockChange = stockChangeForReturn(input.condition, input.quantity);
        if (stockChange > 0) {
          await tx.inventory.update({ where: { id: line.stockId }, data: { quantityOnHand: { increment: stockChange } } });
          await tx.stockMovement.create({
            data: { stockId: line.stockId, movementType: 'RETURN', quantityChange: stockChange, orderNumber, operatorId },
          });
        }

        registered.push({
          lineNumber: input.lineNumber,
          sku: line.stock.sku,
          stockId: line.stockId,
          quantity: input.quantity,
          condition: input.condition,
        });
      }
      return registered;
    });
  }
}

export const returnService = new ReturnService();
