import { SHIPMENT_STATUSES, type ShipmentStatus } from '../types/index.js';

const ORDER_NUMBER_REGEX = /^ORD-\d{4}-\d{6}$/;

export function isValidOrderNumber(value: string): boolean {
  return ORDER_NUMBER_REGEX.test(value);
}

export function isValidShipmentStatus(value: string): value is ShipmentStatus {
  return (SHIPMENT_STATUSES as readonly string[]).includes(value);
}
