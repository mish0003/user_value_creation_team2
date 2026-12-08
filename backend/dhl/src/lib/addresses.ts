import type { Address, ShipmentLeg } from '../types/index.js';

export const HK_SUPPLIER_ADDRESS: Address = {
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

export const PRINT_SHOP_ADDRESS: Address = {
  recipient_name: 'PRINTZ print shop',
  street: 'Printweg',
  house_number: '1',
  postal_code: '4381 AA',
  city: 'Vlissingen',
  country: 'NL',
};

export const DEFAULT_LEG_ADDRESSES: Record<
  ShipmentLeg,
  { pickup: Address; delivery?: Address }
> = {
  hk_to_warehouse: {
    pickup: HK_SUPPLIER_ADDRESS,
    delivery: WAREHOUSE_ADDRESS,
  },
  warehouse_to_printing: {
    pickup: WAREHOUSE_ADDRESS,
    delivery: PRINT_SHOP_ADDRESS,
  },
  print_to_customer: {
    pickup: PRINT_SHOP_ADDRESS,
  },
};
