// One product as other services see it in GET /api/products (contracts.md, section 5.1)
export interface ProductSummary {
  sku: string;
  name: string; // the product name, e.g. Mug; the web shop sends it to printing as product_type
  size: string | null;
  colour: string | null;
  unit_price_cents: number; // whole euro cents, e.g. 1295 = €12.95
  available_quantity: number; // quantity on hand − quantity reserved
}

// One row of the stock overview on the warehouse page (GET /api/stock, our own endpoint)
export interface StockRow extends ProductSummary {
  quantity_on_hand: number; // in the Middelburg warehouse
  quantity_reserved: number;
  quantity_in_transit: number; // dispatched by Hong Kong, not yet received
  quantity_hong_kong: number; // ordered, still at the supplier
  quantity_owned: number; // on hand + in transit + Hong Kong (US-WH-03)
  reorder_point: number;
  reorder_quantity: number;
  below_reorder_point: boolean;
  on_product_list: boolean; // false: the web shop does not show or sell this SKU
  low_stock_alert_open: boolean; // true: the control tower was told this SKU dropped below its reorder point (US-WH-07)
  updated_at: string;
}

export const RESERVATION_STATUSES = ['reserved', 'picked', 'released'] as const;

export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

// One reserved order line (GET /api/reservations, contracts.md section 5.1)
export interface ReservationSummary {
  reservation_ref: string;
  order_number: string;
  line_number: number;
  sku: string;
  quantity: number;
  status: string;
  updated_at: string;
}

// One warehouse alert (GET /api/alerts, our own endpoint)
export interface AlertSummary {
  alert_id: number;
  sku: string | null;
  alert_type: string;
  severity: string;
  message: string;
  is_resolved: boolean;
  created_at: string;
}

// One line of a purchase order to Hong Kong (GET /api/purchase-orders, our own endpoint)
export interface PurchaseOrderLineSummary {
  line_number: number;
  sku: string;
  requested_quantity: number;
  received_quantity: number | null; // null until the goods arrive
}

// One purchase order to Hong Kong (GET /api/purchase-orders, our own endpoint)
export interface PurchaseOrderSummary {
  po_number: string;
  status: string; // PENDING, SENT_TO_SUPPLIER, IN_TRANSIT, ARRIVED or RECEIVED
  trigger_type: string;
  expected_delivery: string | null;
  created_at: string;
  lines: PurchaseOrderLineSummary[];
}

// One shipped order line and what came back of it (GET /api/orders/{order_number}/returns, our own endpoint)
export interface ReturnLineSummary {
  line_number: number;
  sku: string;
  status: string; // reserved, picked or released; only picked lines can come back
  quantity_shipped: number; // 0 when the line never left the warehouse
  quantity_returned: number;
  returnable_quantity: number;
}
