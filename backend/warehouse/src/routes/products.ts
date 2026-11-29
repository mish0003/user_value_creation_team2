import { Router } from 'express';
import { inventoryService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { createMeta } from '../lib/messages.js';
import { calculateAvailableQuantity } from '../lib/stock.js';
import type { ProductSummary } from '../types/index.js';

export const productsRouter = Router();

// Turns a database row into the JSON fields from contracts.md (snake_case)
export function toProductSummary(product: {
  sku: string;
  productName: string;
  size: string | null;
  colour: string | null;
  unitPriceCents: number;
  quantityOnHand: number;
  quantityReserved: number;
}): ProductSummary {
  return {
    sku: product.sku,
    name: product.productName,
    size: product.size,
    colour: product.colour,
    unit_price_cents: product.unitPriceCents,
    available_quantity: calculateAvailableQuantity(product.quantityOnHand, product.quantityReserved),
  };
}

// GET /api/products – product list for the web shop (WH-13)
productsRouter.get('/', asyncHandler(async (_req, res) => {
  const products = await inventoryService.getProducts();

  res.json({
    meta: createMeta('product_list'),
    data: { products: products.map(toProductSummary) },
  });
}));
