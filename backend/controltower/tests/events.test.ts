import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { example } from './helpers/events.js';

// Replace the real services, so the route tests do not need the SQLite database
const { receiveEvent, getEvents } = vi.hoisted(() => ({ receiveEvent: vi.fn(), getEvents: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ orderService: { getOrders: vi.fn() }, eventService: { receiveEvent, getEvents } }));
import { app } from '../src/app.js';

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));
beforeEach(() => { receiveEvent.mockReset(); getEvents.mockReset(); });

function post(body: unknown) {
  return fetch(`${baseUrl}/api/events`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

describe('POST /api/events', () => {
  it('accepts an event with 202 and data.event_id', async () => {
    receiveEvent.mockResolvedValue({ eventId: 42, duplicate: false });
    const body = example('order_created');

    const response = await post(body);
    const json = await response.json();

    expect(response.status).toBe(202);
    expect(json.meta).toMatchObject({ source: 'controltower', message_type: 'event_received', version: 1 });
    expect(json.data).toEqual({ event_id: 42, duplicate: false });
    expect(receiveEvent).toHaveBeenCalledWith(expect.objectContaining({ meta: expect.objectContaining({ message_id: body.meta.message_id }) }));
  });

  it('answers a repeated message_id with 202 and the original event_id', async () => {
    receiveEvent.mockResolvedValue({ eventId: 42, duplicate: true });
    const response = await post(example('sent_to_print'));
    expect(response.status).toBe(202);
    expect((await response.json()).data).toEqual({ event_id: 42, duplicate: true });
  });

  it('returns 400 VALIDATION_ERROR for an unknown event type', async () => {
    const body = example('sent_to_print');
    body.meta.message_type = 'teleported';
    const response = await post(body);
    const json = await response.json();
    expect(response.status).toBe(400);
    expect(json.error.code).toBe('VALIDATION_ERROR');
    expect(json.error.details[0].field).toBe('meta.message_type');
    expect(receiveEvent).not.toHaveBeenCalled();
  });

  it('lists missing data fields in error.details', async () => {
    const body = example('in_transit');
    delete body.data.eta;
    const json = await (await post(body)).json();
    expect(json.error.details.map((d: { field: string }) => d.field)).toEqual(['data.eta']);
  });

  it('returns 500 INTERNAL_ERROR when storing fails', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      receiveEvent.mockRejectedValue(new Error('disk full'));
      const response = await post(example('delivered'));
      expect(response.status).toBe(500);
      expect((await response.json()).error.code).toBe('INTERNAL_ERROR');
    } finally { logger.mockRestore(); }
  });
});

describe('GET /api/events', () => {
  const stored = example('delivered');
  const row = {
    id: 7, messageId: stored.meta.message_id, messageType: 'delivered', source: 'dhl',
    orderNumbers: '["ORD-2026-000123"]', sentAt: new Date(stored.meta.sent_at),
    receivedAt: new Date('2026-11-28T10:00:01Z'), envelope: JSON.stringify(stored),
  };

  it('returns the feed with the full original envelopes', async () => {
    getEvents.mockResolvedValue([row]);
    const response = await fetch(`${baseUrl}/api/events`);
    const json = await response.json();
    expect(response.status).toBe(200);
    expect(json.meta.message_type).toBe('event_list');
    expect(json.data.events).toEqual([{ event_id: 7, received_at: '2026-11-28T10:00:01.000Z', meta: stored.meta, data: stored.data }]);
    expect(getEvents).toHaveBeenCalledWith({ source: undefined, orderNumber: undefined });
  });

  it('passes the source and order_number filters to the service', async () => {
    getEvents.mockResolvedValue([]);
    await fetch(`${baseUrl}/api/events?source=dhl&order_number=ORD-2026-000123`);
    expect(getEvents).toHaveBeenCalledWith({ source: 'dhl', orderNumber: 'ORD-2026-000123' });
  });

  it('returns 400 for a wrong filter', async () => {
    const response = await fetch(`${baseUrl}/api/events?source=ups&order_number=123`);
    const json = await response.json();
    expect(response.status).toBe(400);
    expect(json.error.details.map((d: { field: string }) => d.field).sort()).toEqual(['order_number', 'source']);
    expect(getEvents).not.toHaveBeenCalled();
  });
});
