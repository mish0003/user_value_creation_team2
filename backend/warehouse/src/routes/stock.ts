import { Router } from 'express';
import { z } from 'zod';
import { inventoryService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { AppError } from '../lib/errors.js';
import { calculateAvailableQuantity, isBelowReorderPoint } from '../lib/stock.js';
import { toProductSummary } from './products.js';
import type { StockRow } from '../types/index.js';

export const stockRouter = Router();

// Query parameters arrive as text, so quantity is turned into a number first
const availabilityQuerySchema = z.object({
  sku: z.string().min(1),
  quantity: z.coerce.number().int().positive(),
});

// Turns a database row into a row of the stock overview (snake_case, ISO dates)
function toStockRow(product: Parameters<typeof toProductSummary>[0] & {
  quantityInTransit: number;
  quantityHongKong: number;
  reorderPoint: number;
  reorderQuantity: number;
  updatedAt: Date;
}): StockRow {
  const summary = toProductSummary(product);
  return {
    ...summary,
    quantity_on_hand: product.quantityOnHand,
    quantity_reserved: product.quantityReserved,
    quantity_in_transit: product.quantityInTransit,
    quantity_hong_kong: product.quantityHongKong,
    reorder_point: product.reorderPoint,
    reorder_quantity: product.reorderQuantity,
    below_reorder_point: isBelowReorderPoint(summary.available_quantity, product.reorderPoint),
    updated_at: product.updatedAt.toISOString(),
  };
}

// GET /api/stock – the full stock picture for the warehouse page (T17).
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
stockRouter.get('/', asyncHandler(async (_req, res) => {
  const products = await inventoryService.getProducts();

  res.json({
    meta: createMeta('stock_list'),
    data: { stock: products.map(toStockRow) },
  });
}));

// GET /api/stock/availability?sku=SKU02LW&quantity=5 – check availability, reserves nothing (WH-03, contracts.md 5.1)
stockRouter.get('/availability', asyncHandler(async (req, res) => {
  const { sku, quantity } = availabilityQuerySchema.parse(req.query);

  const product = await inventoryService.getProductBySku(sku);
  if (!product) {
    throw new AppError(404, 'NOT_FOUND', `SKU ${sku} does not exist`);
  }

  const available = calculateAvailableQuantity(product.quantityOnHand, product.quantityReserved);
  res.json({
    meta: createMeta('stock_availability'),
    data: {
      sku,
      requested: quantity,
      available_quantity: available,
      shortfall: Math.max(quantity - available, 0),
    },
  });
}));
