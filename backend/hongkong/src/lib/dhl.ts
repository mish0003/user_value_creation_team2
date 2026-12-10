// The DHL booking for a dispatched purchase order: DHL picks the blanks up in Hong Kong and delivers them to the
// warehouse (leg hk_to_warehouse, DHL user story US-LSP-10 "Inbound shipments Hong Kong → Warehouse").

export const DHL_LEG = 'hk_to_warehouse';

// Blanks travel in bulk cartons, so every Hong Kong shipment is size L (as in DHL's own test for this leg)
export const BLANKS_SIZE = 'L';

// The Hong Kong data has no weights, so the weight is an estimate per unit (a mug or a stuffed animal is about 0.5 kg)
export const UNIT_WEIGHT_KG = 0.5;

export interface Address {
  recipient_name: string;
  street: string;
  house_number: string;
  postal_code: string;
  city: string;
  country: string;
}

// The same addresses DHL uses as default for this leg (backend/dhl/src/lib/addresses.ts)
export const HONG_KONG_SUPPLIER_ADDRESS: Address = {
  recipient_name: 'Hong Kong Supplier',
  street: 'Harbour Road',
  house_number: '88',
  postal_code: '999077',
  city: 'Hong Kong',
  country: 'HK',
};

export const WAREHOUSE_ADDRESS: Address = {
  recipient_name: 'NL Warehouse',
  street: 'Havenweg',
  house_number: '5',
  postal_code: '4381 AA',
  city: 'Vlissingen',
  country: 'NL',
};

interface ShippedLine {
  sku: string;
  quantity: number;
}

// What DHL shows as product, e.g. 'Blanks: SKU02LW × 200, SKU01SB × 100'
export function describeContents(lines: ShippedLine[]): string {
  return `Blanks: ${lines.map((line) => `${line.sku} × ${line.quantity}`).join(', ')}`;
}

// Estimated weight in kg, rounded to 0.1 kg and at least 1 kg; DHL needs a weight above 0
export function estimateWeightKg(lines: ShippedLine[]): number {
  const units = lines.reduce((sum, line) => sum + line.quantity, 0);
  return Math.max(1, Math.round(units * UNIT_WEIGHT_KG * 10) / 10);
}

// POST address of DHL's bookings. DHL_URL may be given with or without /api (Printing uses http://dhl:3005/api,
// docker-compose gives Hong Kong http://dhl:3005). Null without DHL_URL: then no booking is made, e.g. in unit tests.
export function getDhlBookingsUrl(dhlUrl: string | undefined = process.env.DHL_URL): string | null {
  if (!dhlUrl) return null;
  const base = dhlUrl.replace(/\/+$/, '');
  return `${base.endsWith('/api') ? base : `${base}/api`}/bookings`;
}
