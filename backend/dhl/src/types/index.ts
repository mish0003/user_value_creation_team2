export const SHIPMENT_STATUSES = [
  'booked',
  'picked_up',
  'in_transit',
  'delivered',
  'failed_delivery',
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export interface ShipmentSummary {
  shipment_id: string;
  order_number: string;
  status: string;
  eta: string | null;
  updated_at: string;
}
