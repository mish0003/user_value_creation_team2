import { api } from '#lib/api.js';

export interface OrderOverview {
  eta?: string | null;
  delivered_at?: string | null;
  order_number: string;
  customer_type: 'B2C' | 'B2B';
  status: string;
  open_exceptions: string[];
  promised_delivery_date: string;
  last_update_at: string;
  responsible_partner: string | null;
}

type ApiRequester = (path: string, options?: RequestInit) => Promise<unknown>;

export function isOrder(value: unknown): value is OrderOverview {
  if (!value || typeof value !== 'object') return false;
  const order = value as Record<string, unknown>;
  return typeof order.order_number === 'string'
    && (order.customer_type === 'B2C' || order.customer_type === 'B2B')
    && typeof order.status === 'string'
    && Array.isArray(order.open_exceptions)
    && order.open_exceptions.every((exception) => typeof exception === 'string')
    && typeof order.promised_delivery_date === 'string'
    && typeof order.last_update_at === 'string'
    && (order.responsible_partner === null || typeof order.responsible_partner === 'string');
}

export async function loadOrders(requester: ApiRequester = api) {
  try {
    const payload = await requester('/controltower/api/orders', { signal: AbortSignal.timeout(5000) });
    const body = payload as { data?: { orders?: unknown } } | null;
    const orders = body?.data?.orders;
    if (!Array.isArray(orders) || !orders.every(isOrder)) {
      throw new Error('The API returned an invalid order overview');
    }
    return { orders, unavailable: false };
  } catch {
    return { orders: [] as OrderOverview[], unavailable: true };
  }
}

export async function loadOrderHistory(query: string, offset: number, requester: ApiRequester = api) {
  const params = new URLSearchParams({ query: query.trim(), offset: String(offset), limit: '50' });
  const payload = await requester(`/controltower/api/orders/history?${params}`, { signal: AbortSignal.timeout(5000) });
  const data = (payload as { data?: { orders?: unknown; has_more?: unknown } })?.data;
  if (!Array.isArray(data?.orders) || !data.orders.every(isOrder) || typeof data.has_more !== 'boolean') {
    throw new Error('Invalid completed order response');
  }
  return { orders: data.orders, hasMore: data.has_more };
}
