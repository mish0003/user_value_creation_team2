import { createHash } from 'node:crypto';
import { z } from 'zod';
import { parseEvent } from '../lib/eventSchemas.js';
import { EventService } from './EventService.js';
import { OrderService } from './OrderService.js';
const shipment = z.object({ shipment_id: z.string().min(1), order_number: z.string(), status: z.string(), eta: z.string().datetime({ offset: true }).nullable(), updated_at: z.string().datetime({ offset: true }) });
export class DhlRefreshError extends Error {
    constructor(public status: number, message: string) { super(message); }
}
export class DhlRefreshService {
    constructor(private request: typeof fetch = fetch) { }
    async refresh(orderNumber: string) {
        if (!await new OrderService().getOrderStatus(orderNumber))
            throw new DhlRefreshError(404, 'Order not found');
        const base = (process.env.DHL_URL || 'http://localhost:3005/api').replace(/\/$/, '');
        let response: Response;
        try {
            response = await this.request(`${base}/shipments?order_number=${encodeURIComponent(orderNumber)}`, { signal: AbortSignal.timeout(5000) });
        }
        catch {
            throw new DhlRefreshError(502, 'DHL is unavailable; the last known order state is unchanged');
        }
        if (!response.ok)
            throw new DhlRefreshError(502, 'DHL could not return shipment status');
        let payload: {
            data: {
                shipments: ReturnType<typeof shipment.parse>[];
            };
        };
        try {
            payload = z.object({ data: z.object({ shipments: z.array(shipment) }) }).parse(await response.json());
        }
        catch {
            throw new DhlRefreshError(502, 'DHL returned an invalid shipment snapshot');
        }
        const rows = payload.data.shipments.filter(row => row.order_number === orderNumber).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
        if (!rows.length)
            throw new DhlRefreshError(404, 'DHL has no shipment for this order');
        // One order may have several shipments. Applying one snapshot as a whole-order update would hide partial fulfilment.
        if (rows.length !== 1)
            throw new DhlRefreshError(409, 'This order has multiple shipments; inspect DHL before updating its aggregate status');
        const row = rows[0];
        const data: Record<string, unknown> = { order_number: orderNumber, shipment_id: row.shipment_id };
        let type = row.status;
        if (type === 'in_transit') {
            if (!row.eta)
                throw new DhlRefreshError(502, 'DHL supplied no ETA for an in-transit shipment');
            data.eta = row.eta;
        }
        else if (type === 'delivered' || type === 'failed_delivery') {
            let detail: Record<string, unknown>;
            try {
                const res = await this.request(`${base}/shipments/${encodeURIComponent(row.shipment_id)}`, { signal: AbortSignal.timeout(5000) });
                if (!res.ok)
                    throw new Error();
                detail = (await res.json() as {
                    data: {
                        shipment: Record<string, unknown>;
                    };
                }).data.shipment;
            }
            catch {
                throw new DhlRefreshError(502, 'DHL detail evidence is unavailable; no delivery information was invented');
            }
            if (type === 'delivered') {
                if (typeof detail.delivered_at !== 'string')
                    throw new DhlRefreshError(502, 'DHL supplied no actual delivery time');
                data.delivered_at = detail.delivered_at;
            }
            else {
                type = 'delivery_failed';
                const logs = Array.isArray(detail.logs) ? detail.logs as Record<string, unknown>[] : [];
                const failure = logs.filter(log => log.event_type === 'failed_delivery' || log.event_type === 'delivery_failed').sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
                if (!failure?.reason || !failure.next_attempt_date)
                    throw new DhlRefreshError(502, 'DHL supplied no failed-delivery reason or next attempt');
                data.reason = failure.reason;
                data.next_attempt_date = failure.next_attempt_date;
            }
        }
        else if (type === 'unknown') {
            type = 'shipment_unknown';
            data.reason = 'package_lost';
        }
        else if (type !== 'picked_up')
            throw new DhlRefreshError(409, `DHL status ${type} has no agreed lifecycle event; no update applied`);
        const hex = createHash('sha256').update(JSON.stringify(row)).digest('hex');
        const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
        await new EventService().receiveEvent(parseEvent({ meta: { message_id: id, message_type: type, source: 'dhl', sent_at: row.updated_at, version: 1 }, data }));
        return new OrderService().getOrderStatus(orderNumber);
    }
}
