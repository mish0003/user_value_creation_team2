import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// US-HK-11: POST /api/purchase-orders/{po_number}/dispatch with quantities. The service is a fake.
const { dispatch } = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ purchaseOrderService: { dispatch } }));
import { app } from '../src/app.js';

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  baseUrl = `http://localhost:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  vi.resetAllMocks();
});

const dispatched = {
  poNumber: 'PO-2026-000045', status: 'dispatched', plannedDispatchDate: '2026-12-18',
  receivedAt: new Date('2026-11-27T02:00:00Z'), updatedAt: new Date('2026-11-29T10:00:00Z'),
  lines: [{ lineNumber: 1, sku: 'SKU02LW', quantity: 200 }, { lineNumber: 2, sku: 'SKU01SB', quantity: 100 }],
  shipments: [{ eta: '2026-12-14', poDispatchedSentAt: new Date('2026-11-29T10:00:01Z') }],
};

function post(body: unknown) {
  return fetch(`${baseUrl}/api/purchase-orders/PO-2026-000045/dispatch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('dispatch fewer units than ordered (US-HK-11)', () => {
  it('passes the entered quantities to the service', async () => {
    dispatch.mockResolvedValue({ purchaseOrder: dispatched, controlTowerNotified: true });

    const response = await post({ lines: [{ line_number: 2, quantity: 60 }] });

    expect(response.status).toBe(200);
    expect(dispatch).toHaveBeenCalledWith('PO-2026-000045', expect.any(Date), [{ lineNumber: 2, quantity: 60 }]);
    expect((await response.json()).data.control_tower_notified).toBe(true);
  });

  it('dispatches everything in full when the body has no lines, like the Dispatch button', async () => {
    dispatch.mockResolvedValue({ purchaseOrder: dispatched, controlTowerNotified: true });
    await post({});
    expect(dispatch).toHaveBeenCalledWith('PO-2026-000045');
  });

  it.each([
    [{ lines: [{ line_number: 2, quantity: 0 }] }, 'lines.0.quantity', 'quantity must be at least 1'],
    [{ lines: [{ line_number: 2, quantity: 2.5 }] }, 'lines.0.quantity', 'quantity must be a whole number'],
    [{ lines: [{ line_number: 2, quantity: '60' }] }, 'lines.0.quantity', 'quantity must be a whole number'],
  ])('refuses %j with 400 before the service is called', async (body, field, message) => {
    const response = await post(body);
    const answer = await response.json();

    expect(response.status).toBe(400);
    expect(answer.error.details).toEqual([{ field, message }]);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('refuses an empty list of lines', async () => {
    const response = await post({ lines: [] });
    expect(response.status).toBe(400);
    expect(dispatch).not.toHaveBeenCalled();
  });
});
