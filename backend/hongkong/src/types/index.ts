// Purchase order statuses from contracts.md, section 5.4
export const PURCHASE_ORDER_STATUSES = ['received', 'dispatched'] as const;

export type PurchaseOrderStatus = (typeof PURCHASE_ORDER_STATUSES)[number];

// One order line as the API returns it (contracts.md, section 2: order line)
export interface PurchaseOrderLineSummary {
  line_number: number;
  sku: string;
  quantity: number;
}

// One purchase order as the API returns it (contracts.md, section 5.4, plus the fields the list page needs)
export interface PurchaseOrderSummary {
  po_number: string;
  status: string;
  planned_dispatch_date: string;
  eta: string | null;
  // Whether the control tower got the dispatch notice; null while the purchase order is not dispatched
  dispatch_notice_sent: boolean | null;
  lines: PurchaseOrderLineSummary[];
  received_at: string;
  updated_at: string;
}

// One shipment (ASN) of a purchase order, for the detail view (US-HK-04).
// status: in_transit, or in_customs while customs holds it (then customs_location and expected_release_date are filled).
export interface ShipmentSummary {
  asn_number: string;
  status: string;
  dispatched_at: string;
  eta: string;
  // Whether the control tower got the dispatch notice
  dispatch_notice_sent: boolean;
  customs_location: string | null;
  expected_release_date: string | null;
  lines: PurchaseOrderLineSummary[];
}

// One purchase order with its shipments, newest first (GET /api/purchase-orders/{po_number}, US-HK-04).
// The contract fields (po_number, status, eta) stay the same; shipments is extra information for our detail page.
export interface PurchaseOrderDetail extends PurchaseOrderSummary {
  shipments: ShipmentSummary[];
}
