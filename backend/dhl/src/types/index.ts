export const SHIPMENT_LEGS = [
  'hk_to_warehouse',
  'warehouse_to_printing',
  'print_to_customer',
] as const;

export type ShipmentLeg = (typeof SHIPMENT_LEGS)[number];

export const SHIPMENT_STATUSES = [
  'booked',
  'picked_up',
  'in_transit',
  'delivered',
  'failed_delivery',
  'unknown',
  'stuck_in_customs',
] as const;

export type ShipmentStatus = (typeof SHIPMENT_STATUSES)[number];

export const FAILED_DELIVERY_REASONS = [
  'incorrect_address',
  'customer_not_home',
] as const;

export type FailedDeliveryReason = (typeof FAILED_DELIVERY_REASONS)[number];

export interface Address {
  recipient_name: string;
  street: string;
  house_number: string;
  postal_code: string;
  city: string;
  country: string;
}

export interface ShipmentSummary {
  shipment_id: string;
  order_number: string;
  leg: string;
  status: string;
  eta: string | null;
  updated_at: string;
}

export interface ShipmentLogEntry {
  event_type: string;
  reason: string | null;
  next_attempt_date: string | null;
  resolved: boolean;
  created_at: string;
}

export interface ShipmentDetail extends ShipmentSummary {
  leg: string;
  product_type: string;
  size: string;
  weight_kg: number;
  pickup_address: Address;
  delivery_address: Address;
  delivered_at: string | null;
  capacity_date: string | null;
  logs: ShipmentLogEntry[];
}
