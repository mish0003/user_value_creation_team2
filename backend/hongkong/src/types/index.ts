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
  // ASN of the latest shipment; null while nothing is dispatched
  asn_number: string | null;
  // Whether the control tower received po_dispatched for the latest shipment; null while nothing is dispatched
  dispatch_notice_sent: boolean | null;
  lines: PurchaseOrderLineSummary[];
  received_at: string;
  updated_at: string;
}
