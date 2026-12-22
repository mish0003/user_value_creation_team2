import { Router } from 'express';
import { z } from 'zod';
import { inventoryService, reorderSettingsService, stockAlertService, stockCorrectionService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { AppError } from '../lib/errors.js';
import { calculateAvailableQuantity, calculateQuantityOwned, calculateShortfall, isBelowReorderPoint } from '../lib/stock.js';
import { isOnProductList } from '../lib/productList.js';
import { isValidSku, SKU_FORMAT_MESSAGE } from '../lib/sku.js';
import { canChangeReorderSettings, ROLES } from '../lib/roles.js';
import { toProductSummary } from './products.js';
import type { StockRow } from '../types/index.js';

export const stockRouter = Router();

// Query parameters arrive as text, so quantity is turned into a number first
const availabilityQuerySchema = z.object({
  sku: z.string().refine(isValidSku, SKU_FORMAT_MESSAGE), // WH-01: e.g. SKU02LW
  quantity: z.coerce.number().int().positive(),
});

// Body of POST /api/stock/corrections in the meta/data format; only "data" is used.
// quantity_on_hand is the counted stock in Middelburg; 0 is allowed (the shelf is empty).
// operator_id is optional: the warehouse has no login, so it is the name typed on the page (warehouse ERD).
const stockCorrectionSchema = z.object({
  data: z.object({
    sku: z.string().refine(isValidSku, SKU_FORMAT_MESSAGE), // WH-01: e.g. SKU02LW
    quantity_on_hand: z.number().int().min(0),
    operator_id: z.string().trim().min(1).max(100).optional(),
  }),
});

const skuParamsSchema = z.object({
  sku: z.string().refine(isValidSku, SKU_FORMAT_MESSAGE), // WH-01: e.g. SKU02LW
});

// Body of PUT /api/stock/{sku}/reorder-settings in the meta/data format; only "data" is used.
// role is the control tower role the change is made with (US-CT-04); only a supervisor may change these values.
const reorderSettingsSchema = z.object({
  data: z.object({
    reorder_point: z.number().int().min(0), // 0: never re-order
    reorder_quantity: z.number().int().positive(), // at least 1 per purchase order
    role: z.enum(ROLES),
  }),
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

// POST /api/stock/corrections – stock correction for the demo (WH-16, US-WH-15).
// Sets the quantity on hand of one SKU, then runs the low-stock check from US-WH-07 straight away:
// when the available stock drops below the reorder point, the control tower gets the low_stock message.
// The check is awaited here (not in the background), so the page can say whether the message went out.
// Answers with the corrected stock row, so the overview shows the new quantity immediately.
// Our own endpoint for our own page (contracts.md, section 5: services add their own frontend endpoints).
stockRouter.post('/corrections', asyncHandler(async (req, res) => {
  const { data } = stockCorrectionSchema.parse(req.body);

  const correction = await stockCorrectionService.correctStock(data.sku, data.quantity_on_hand, data.operator_id ?? null);

  // The correction is already saved; a failing check or an unreachable control tower only gives a warning
  let lowStockMessageSent = false;
  let lowStockResolvedSent = false;
  let warning: string | null = null;
  try {
    // A warehouse action: changed numbers while still below the reorder point are reported again
    const [check] = await stockAlertService.checkLowStock([correction.stockId], { reportChanges: true });
    if (check?.action === 'open_alert' || check?.action === 'update_alert') {
      lowStockMessageSent = check.controlTowerNotified === true;
      if (!lowStockMessageSent) {
        warning = `Stock corrected, but the control tower has not been told about the low stock yet (${check.controlTowerError}); the warehouse keeps trying`;
      }
    } else if (check?.action === 'resolve_alert') {
      lowStockResolvedSent = check.controlTowerNotified === true;
      if (!lowStockResolvedSent) {
        warning = `Stock corrected, but the control tower has not been told yet that the stock is back (${check.controlTowerError}); the warehouse keeps trying`;
      }
    }
  } catch (error) {
    console.error('[warehouse] low-stock check after a stock correction failed:', error);
    warning = 'Stock corrected, but the low-stock check failed';
  }

  const product = await inventoryService.getStockBySku(data.sku);
  if (!product) {
    throw new AppError(404, 'NOT_FOUND', `SKU ${data.sku} is not on the product list`);
  }

  res.json({
    meta: createMeta('stock_correction'),
    data: {
      stock: toStockRow(product),
      previous_quantity_on_hand: correction.previousQuantityOnHand,
      quantity_change: correction.quantityChange,
      low_stock_message_sent: lowStockMessageSent,
      low_stock_resolved_sent: lowStockResolvedSent,
      warning,
    },
  });
}));

// PUT /api/stock/SKU02LW/reorder-settings – new reorder point and reorder quantity from the control tower
// (WH-07, US-WH-16, US-CT-04). Only the supervisor role may change them (403 FORBIDDEN otherwise).
// The low-stock check runs straight away with the new values: a higher reorder point can open a low-stock alert
// (and send low_stock), a lower one can resolve it. The nightly purchase orders use them from their next run.
// Our own endpoint for the control tower page (contracts.md, section 5: services add their own frontend endpoints).
stockRouter.put('/:sku/reorder-settings', asyncHandler(async (req, res) => {
  const { sku } = skuParamsSchema.parse(req.params);
  const { data } = reorderSettingsSchema.parse(req.body);

  if (!canChangeReorderSettings(data.role)) {
    throw new AppError(403, 'FORBIDDEN', 'Only a supervisor can change the reorder point and reorder quantity');
  }

  const change = await reorderSettingsService.updateReorderSettings(sku, data.reorder_point, data.reorder_quantity);

  // The new values are already saved; a failing check or an unreachable control tower only gives a warning
  let lowStockMessageSent = false;
  let lowStockResolvedSent = false;
  let warning: string | null = null;
  try {
    // A warehouse action: changed numbers while still below the reorder point are reported again
    const [check] = await stockAlertService.checkLowStock([change.stockId], { reportChanges: true });
    if (check?.action === 'open_alert' || check?.action === 'update_alert') {
      lowStockMessageSent = check.controlTowerNotified === true;
      if (!lowStockMessageSent) {
        warning = `Reorder settings saved, but the control tower has not been told about the low stock yet (${check.controlTowerError}); the warehouse keeps trying`;
      }
    } else if (check?.action === 'resolve_alert') {
      lowStockResolvedSent = check.controlTowerNotified === true;
      if (!lowStockResolvedSent) {
        warning = `Reorder settings saved, but the control tower has not been told yet that the stock is back (${check.controlTowerError}); the warehouse keeps trying`;
      }
    }
  } catch (error) {
    console.error('[warehouse] low-stock check after a reorder settings change failed:', error);
    warning = 'Reorder settings saved, but the low-stock check failed';
  }

  const product = await inventoryService.getStockBySku(sku);
  if (!product) {
    throw new AppError(404, 'NOT_FOUND', `SKU ${sku} is not on the product list`);
  }

  res.json({
    meta: createMeta('reorder_settings_changed'),
    data: {
      stock: toStockRow(product),
      previous_reorder_point: change.previousReorderPoint,
      previous_reorder_quantity: change.previousReorderQuantity,
      low_stock_message_sent: lowStockMessageSent,
      low_stock_resolved_sent: lowStockResolvedSent,
      warning,
    },
  });
}));
