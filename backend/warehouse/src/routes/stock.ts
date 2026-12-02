import { Router } from 'express';
import { z } from 'zod';
import { inventoryService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { AppError } from '../lib/errors.js';
import { calculateAvailableQuantity, calculateQuantityOwned, calculateShortfall, isBelowReorderPoint } from '../lib/stock.js';
import { isOnProductList } from '../lib/productList.js';
import { isValidSku, SKU_FORMAT_MESSAGE } from '../lib/sku.js';
import { toProductSummary } from './products.js';
import type { StockRow } from '../types/index.js';

export const stockRouter = Router();

// Query parameters arrive as text, so quantity is turned into a number first
const availabilityQuerySchema = z.object({
  sku: z.string().refine(isValidSku, SKU_FORMAT_MESSAGE), // WH-01: e.g. SKU02LW
  quantity: z.coerce.number().int().positive(),
});

// Turns a database row into a row of the stock overview (snake_case, ISO dates)
function toStockRow(product: Parameters<typeof toProductSummary>[0] & {
  quantityInTransit: number;
  quantityHongKong: number;
  reorderPoint: number;
  reorderQuantity: number;
  onProductList: boolean;
  updatedAt: Date;
  alerts?: { id: number }[];
}): StockRow {
  const summary = toProductSummary(product);
  return {
    ...summary,
    quantity_on_hand: product.quantityOnHand,
    quantity_reserved: product.quantityReserved,
    quantity_in_transit: product.quantityInTransit,
    quantity_hong_kong: product.quantityHongKong,
    quantity_owned: calculateQuantityOwned(product.quantityOnHand, product.quantityInTransit, product.quantityHongKong),
    reorder_point: product.reorderPoint,
    reorder_quantity: product.reorderQuantity,
    below_reorder_point: isBelowReorderPoint(summary.available_quantity, product.reorderPoint),
    on_product_list: product.onProductList,
    low_stock_alert_open: (product.alerts?.length ?? 0) > 0,
    updated_at: product.updatedAt.toISOString(),
  };
}

// GET /api/stock – the full stock picture for the warehouse page (T17).
// Shows every SKU, also the ones that are not on the product list, so the warehouse sees what the shop hides.
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
stockRouter.get('/', asyncHandler(async (_req, res) => {
  const products = await inventoryService.getProducts();

  res.json({
    meta: createMeta('stock_list'),
    data: { stock: products.map(toStockRow) },
  });
}));

// GET /api/stock/availability?sku=SKU02LW&quantity=5 – check availability, reserves nothing (WH-03, US-WH-04, contracts.md 5.1).
// It only reads the stock: nothing is reserved and no quantity changes.
stockRouter.get('/availability', asyncHandler(async (req, res) => {
  const { sku, quantity } = availabilityQuerySchema.parse(req.query);

  // A SKU that is not on the client's fixed product list cannot be ordered, so it is treated as unknown (WH-01)
  const product = await inventoryService.getProductBySku(sku);
  if (!product || !isOnProductList(product)) {
    throw new AppError(404, 'NOT_FOUND', `SKU ${sku} is not on the product list`);
  }

  const available = calculateAvailableQuantity(product.quantityOnHand, product.quantityReserved);
  res.json({
    meta: createMeta('stock_availability'),
    data: {
      sku,
      requested: quantity,
      available_quantity: available,
      shortfall: calculateShortfall(quantity, available),
    },
  });
}));
