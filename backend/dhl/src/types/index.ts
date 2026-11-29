export const SHIPMENT_STATUSES = [
  'booked',
  'picked_up',
  'in_transit',
  'delivered',
  'failed_delivery',
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const FAILED_DELIVERY_REASONS = [
  'incorrect_address',
  'customer_not_home',
] as const;

export type FailedDeliveryReason = (typeof FAILED_DELIVERY_REASONS)[number];

export interface ShipmentSummary {
  shipment_id: string;
  order_number: string;
  status: string;
  eta: string | null;
  updated_at: string;
}
