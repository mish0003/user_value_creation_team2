import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ZodError } from 'zod';

// US-CT-12: the order status changes from Sent to print to Printed / Ready only through partner events.
// No code change was needed; these tests make sure it stays that way.
const { getOrderStatus, receiveEvent } = vi.hoisted(() => ({ getOrderStatus: vi.fn(), receiveEvent: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ orderService: { getOrderStatus }, eventService: { receiveEvent } }));

import { app } from '../src/app.js';
import { ordersRouter } from '../src/routes/orders.js';
import { parseEvent } from '../src/lib/eventSchemas.js';
import { applyEvent, type OrderState } from '../src/lib/projection.js';
import { example } from './helpers/events.js';

const ORDER = 'ORD-2026-000123';

// An order with the given status, as the control tower stores it
function order(status: string): OrderState {
  return {
    orderNumber: ORDER, customerType: 'B2C', status, openExceptions: '[]',
    promisedDeliveryDate: '2026-12-04', lastUpdateAt: new Date('2026-11-28T09:00:00Z'), responsiblePartner: null,
  };
}

// The event, sent by the given service
function eventFrom(type: string, source: string) {
  const body = example(type);
  body.meta.source = source;
  return body;
}

// True when the control tower refuses the event because of its source
function isRefusedBecauseOfSource(body: unknown): boolean {
  try {
    parseEvent(body);
    return false;
  } catch (error) {
    return error instanceof ZodError && error.issues.some((issue) => issue.path.join('.') === 'meta.source');
  }
}

describe('US-CT-12 Sent to print is set by the warehouse pick event', () => {
  it('sets Sent to print when the warehouse sends sent_to_print', () => {
    const next = applyEvent(order('received_reserved'), parseEvent(eventFrom('sent_to_print', 'warehouse')), ORDER);
    expect(next?.status).toBe('sent_to_print');
  });

  it.each(['printing', 'webshop', 'dhl', 'hongkong'])('refuses sent_to_print from %s', (source) => {
    expect(isRefusedBecauseOfSource(eventFrom('sent_to_print', source))).toBe(true);
  });
});

describe('US-CT-12 Printed / Ready is set by the print service', () => {
  it('sets Printed / Ready when printing sends printed', () => {
    const next = applyEvent(order('sent_to_print'), parseEvent(eventFrom('printed', 'printing')), ORDER);
    expect(next?.status).toBe('printed_ready');
  });

  it.each(['warehouse', 'webshop', 'dhl', 'hongkong'])('refuses printed from %s', (source) => {
    expect(isRefusedBecauseOfSource(eventFrom('printed', source))).toBe(true);
  });
});

describe('US-CT-12 no option to change an order status manually', () => {
  let server: Server;
  let base: string;
  beforeAll(() => { server = app.listen(0); base = `http://localhost:${(server.address() as AddressInfo).port}`; });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('has no %s on an order, so the status can only change through events', async (method) => {
    const response = await fetch(`${base}/api/orders/${ORDER}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: method === 'DELETE' ? undefined : JSON.stringify({ data: { status: 'printed_ready' } }),
    });

    expect(response.status).toBe(404);
    expect(getOrderStatus).not.toHaveBeenCalled();
    expect(receiveEvent).not.toHaveBeenCalled();
  });

  // Review of #244 (Venelin): also catch a new write route at another address, e.g. PATCH /api/orders/:orderNumber/status.
  // This reads the list of routes from the orders router itself, so every route that is added later is checked too.
  it('has only GET routes for orders, at any address', () => {
    const routes = ordersRouter.stack.map((layer) => ({
      path: layer.route?.path,
      methods: Object.keys((layer.route as { methods?: Record<string, boolean> } | undefined)?.methods ?? {}),
    }));

    // Every part of the orders router is a route (no middleware that could handle a write) ...
    expect(routes.every((route) => route.path !== undefined)).toBe(true);
    // ... and every route only reads, except routes that ask a partner for its status.
    // Mikolay's PR #242: POST /:orderNumber/refresh-dhl asks DHL; the status still only changes through a DHL event.
    const asksAPartner = (route: { path?: string; methods: string[] }) =>
      route.path === '/:orderNumber/refresh-dhl' && route.methods.every((method) => method === 'post');
    expect(routes.filter((route) => !asksAPartner(route) && route.methods.some((method) => method !== 'get'))).toEqual([]);
    // Make sure the check really looked at the routes
    expect(routes.length).toBeGreaterThan(0);
  });
});
