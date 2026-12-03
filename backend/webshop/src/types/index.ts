// The customer types from contracts.md (section 6, order_created)
export const CUSTOMER_TYPES = ['B2C', 'B2B'] as const;
export type CustomerType = (typeof CUSTOMER_TYPES)[number];

// One order line as other services see it (the Order line object from contracts.md, section 2, plus the price)
export interface OrderLineSummary {
  line_number: number;
  sku: string;
  quantity: number;
  unit_price_cents: number;
}

// One order as it is returned by GET /api/orders.
// There is no status: the status is owned by the control tower (WS-07).
export interface OrderSummary {
  order_number: string;
  customer_type: string;
  recipient_name: string;
  city: string;
  required_delivery_date: string; // YYYY-MM-DD
  promised_delivery_date: string; // YYYY-MM-DD
  created_at: string; // ISO 8601 timestamp in UTC
  lines: OrderLineSummary[];
}

// The logged-in customer, as the auth middleware puts it on the request (US-WS-02)
export interface Customer {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  accountType: string; // personal | business
  companyName: string | null;
  street: string | null;
  houseNumber: string | null;
  postalCode: string | null;
  city: string | null;
  country: string | null;
}

// The optional address a customer saved when registering (US-WS-01). Every field can be null.
export interface SavedAddress {
  street: string | null;
  house_number: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;
}

// A customer account as GET /api/auth/me, login and register return it (snake_case, contracts.md section 1)
export interface AccountSummary {
  email: string;
  first_name: string;
  last_name: string;
  account_type: string;
  company_name: string | null;
  customer_type: CustomerType;
  address: SavedAddress;
}
