// One product as other services see it in GET /api/products (contracts.md, section 5.1)
export interface ProductSummary {
  sku: string;
  name: string; // the product name, e.g. Mug; the web shop sends it to printing as product_type
  size: string | null;
  colour: string | null;
  unit_price_cents: number; // whole euro cents, e.g. 1295 = €12.95
  available_quantity: number; // quantity on hand − quantity reserved
}
