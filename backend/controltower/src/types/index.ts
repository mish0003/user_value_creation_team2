export interface OrderSummary {
  order_number: string;
  customer_type: string;
  status: string;
  open_exceptions: string[];
  promised_delivery_date: string;
  last_update_at: string;
  responsible_partner: string | null;
}
