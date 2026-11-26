export interface OrderOverview {
  order_number: string;
  customer_type: 'B2C' | 'B2B';
  status: string;
  open_exceptions: string[];
  promised_delivery_date: string;
  last_update_at: string;
  responsible_partner: string | null;
}

function isOrder(value: unknown): value is OrderOverview {
  if (!value || typeof value !== 'object') return false;
  const order = value as Record<string, unknown>;
  return typeof order.order_number === 'string'
    && (order.customer_type === 'B2C' || order.customer_type === 'B2B')
    && typeof order.status === 'string'
    && Array.isArray(order.open_exceptions)
    && order.open_exceptions.every((item) => typeof item === 'string')
    && typeof order.promised_delivery_date === 'string'
    && typeof order.last_update_at === 'string'
    && (order.responsible_partner === null || typeof order.responsible_partner === 'string');
}

export async function loadOrders(fetcher: typeof fetch, baseUrl: string) {
  try {
    const response = await fetcher(`${baseUrl.replace(/\/$/, '')}/orders`, {
      signal: AbortSignal.timeout(5000)
    });
    if (!response.ok) throw new Error('Order API is unavailable');
    const body = await response.json();
    if (!Array.isArray(body.data?.orders) || !body.data.orders.every(isOrder)) {
      throw new Error('Order API returned an invalid overview');
    }
    return { orders: body.data.orders as OrderOverview[], unavailable: false };
  } catch {
    return { orders: [] as OrderOverview[], unavailable: true };
  }
}
