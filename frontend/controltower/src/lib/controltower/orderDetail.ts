import { api } from '#lib/api.js';
import type { OrderOverview } from './orders';

export interface OrderDetail extends OrderOverview {
  contact?: {name:string;email:string;phone:string}|null;
  last_event: { message_type: string; source: string; sent_at: string } | null;
  eta: string | null;
}
type Requester = (path: string, options?: RequestInit) => Promise<unknown>;

export async function loadOrderDetail(orderNumber: string, requester: Requester = api) {
  try {
    const response = await requester(`/controltower/api/orders/${encodeURIComponent(orderNumber)}`, { signal: AbortSignal.timeout(5000) });
    const data = (response as { data?: OrderDetail })?.data;
    if (!data || data.order_number !== orderNumber || typeof data.status !== 'string'
      || typeof data.promised_delivery_date !== 'string' || !Array.isArray(data.open_exceptions)
      || !data.open_exceptions.every((value) => typeof value === 'string')
      || !(data.last_event === null || (typeof data.last_event?.message_type === 'string'
        && typeof data.last_event.source === 'string' && typeof data.last_event.sent_at === 'string'))
      || !(data.eta === null || typeof data.eta === 'string')) throw new Error('Invalid order detail');
    return { order: data, unavailable: false, notFound: false };
  } catch (error) {
    return { order: null, unavailable: true, notFound: error instanceof Error && /^404\b/.test(error.message) };
  }
}
