import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { getOrders } = vi.hoisted(() => ({ getOrders: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ orderService: { getOrders }, eventService: {} }));
import { app } from '../src/app.js';

const order = {
  orderNumber: 'ORD-2026-000123', customerType: 'B2B', status: 'in_transit',
  openExceptions: '["failed_delivery"]', promisedDeliveryDate: '2026-11-30',
  lastUpdateAt: new Date('2026-11-27T14:05:00Z'), responsiblePartner: 'dhl',
};

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>((resolve, reject) => {
  server.close((error) => error ? reject(error) : resolve());
}));
beforeEach(() => { getOrders.mockReset(); });

describe('Control Tower API', () => {
  it('retains the template health probe', async () => {
    const response = await fetch(`${baseUrl}/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ status: 'ok', service: 'controltower' });
  });

  it('provides the shared /api/health endpoint', async () => {
    const response = await fetch(`${baseUrl}/api/health`);
    expect(await response.json()).toEqual({ status: 'ok', service: 'controltower' });
  });

  it('returns all seven order overview fields in the contract envelope', async () => {
    getOrders.mockResolvedValue([order]);
    const response = await fetch(`${baseUrl}/api/orders`);
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.meta).toMatchObject({ source: 'controltower', message_type: 'order_list', version: 1 });
    expect(body.meta.message_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(body.meta.sent_at).toISOString()).toBe(body.meta.sent_at);
    expect(body.data.orders).toEqual([{
      order_number: order.orderNumber, customer_type: 'B2B', status: 'in_transit',
      open_exceptions: ['failed_delivery'], promised_delivery_date: '2026-11-30',
      last_update_at: '2026-11-27T14:05:00.000Z', responsible_partner: 'dhl', eta:null, delivered_at:null,
    }]);
  });

  it('returns an empty overview', async () => {
    getOrders.mockResolvedValue([]);
    const response = await fetch(`${baseUrl}/api/orders`);
    expect((await response.json()).data.orders).toEqual([]);
  });

  it('preserves an unassigned partner and empty exception array', async () => {
    getOrders.mockResolvedValue([{ ...order, responsiblePartner: null, openExceptions: '[]' }]);
    const response = await fetch(`${baseUrl}/api/orders`);
    const body = await response.json();
    expect(body.data.orders[0].responsible_partner).toBeNull();
    expect(body.data.orders[0].open_exceptions).toEqual([]);
  });

  it('handles a service failure through the shared error middleware', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      getOrders.mockRejectedValue(new Error('Private database path'));
      const response = await fetch(`${baseUrl}/api/orders`);
      const body = await response.json();
      expect(response.status).toBe(500);
      expect(body.error.code).toBe('INTERNAL_ERROR');
      expect(JSON.stringify(body)).not.toContain('Private database path');
      expect(body).not.toHaveProperty('data');
    } finally { logger.mockRestore(); }
  });

  it('reports corrupt stored exceptions as a server error', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      getOrders.mockResolvedValue([{ ...order, openExceptions: '{}' }]);
      const response = await fetch(`${baseUrl}/api/orders`);
      expect(response.status).toBe(500);
      expect((await response.json()).error.code).toBe('INTERNAL_ERROR');
    } finally { logger.mockRestore(); }
  });

  it('returns a validation error for malformed JSON', async () => {
    const response = await fetch(`${baseUrl}/api/events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{invalid',
    });
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe('VALIDATION_ERROR');
  });

  it('returns a contract-shaped not-found response', async () => {
    const response = await fetch(`${baseUrl}/api/missing`);
    expect(response.status).toBe(404);
    expect((await response.json()).error.code).toBe('NOT_FOUND');
  });
});
