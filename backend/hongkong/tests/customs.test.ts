import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the services with fakes, so the tests need no SQLite file and no control tower
const { placeHold, release } = vi.hoisted(() => ({ placeHold: vi.fn(), release: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ purchaseOrderService: {}, customsService: { placeHold, release } }));
import { AppError } from '../src/lib/errors.js';
import { app } from '../src/app.js';

const shipment = {
  asnNumber: 'ASN-000044', status: 'in_customs', dispatchedAt: new Date('2026-11-23T09:00:00Z'), eta: '2026-12-08',
  poDispatchedSentAt: new Date('2026-11-23T09:00:01Z'), customsLocation: 'Port of Rotterdam', customsReleaseDate: '2099-12-12',
  lines: [{ quantity: 300, purchaseOrderLine: { lineNumber: 1, sku: 'SKU02LW' } }],
};
const purchaseOrder = {
  poNumber: 'PO-2026-000044', status: 'dispatched', plannedDispatchDate: '2026-11-23',
  receivedAt: new Date('2026-11-02T02:00:00Z'), updatedAt: new Date('2026-11-23T09:00:00Z'),
  lines: [{ lineNumber: 1, sku: 'SKU02LW', quantity: 300 }], shipments: [shipment],
};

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

function post(path: string, body?: unknown) {
  return fetch(`${baseUrl}/api/purchase-orders/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('POST /api/purchase-orders/{po_number}/customs-hold (US-HK-09)', () => {
  const hold = { customs_location: '  Port of Rotterdam ', expected_release_date: '2099-12-12' };

  it('places the hold and answers with the shipment in customs', async () => {
    placeHold.mockResolvedValue({ purchaseOrder, controlTowerNotified: true });

    const response = await post('PO-2026-000044/customs-hold', hold);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(placeHold).toHaveBeenCalledWith('PO-2026-000044', { customsLocation: 'Port of Rotterdam', expectedReleaseDate: '2099-12-12' }, expect.any(Date));
    expect(body.meta.message_type).toBe('customs_result');
    expect(body.data.purchase_order.shipments[0]).toMatchObject({ status: 'in_customs', customs_location: 'Port of Rotterdam', expected_release_date: '2099-12-12' });
    expect(body.data.control_tower_notified).toBe(true);
    expect(body.data.warning).toBeNull();
  });

  it('warns when the control tower was not told yet, and that it is sent again automatically', async () => {
    placeHold.mockResolvedValue({ purchaseOrder, controlTowerNotified: false, controlTowerError: 'fetch failed' });
    const body = await (await post('PO-2026-000044/customs-hold', hold)).json();
    expect(body.data.warning).toBe('The customs hold is saved, but the control tower was not told yet: fetch failed. It is sent again automatically.');
  });

  it('returns 400 that names each wrong field: no location, a date that does not exist', async () => {
    const body = await (await post('PO-2026-000044/customs-hold', { customs_location: '   ', expected_release_date: '2026-02-30' })).json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details.map((detail: { field: string }) => detail.field).sort()).toEqual(['customs_location', 'expected_release_date']);
    expect(placeHold).not.toHaveBeenCalled();
  });

  it('returns 400 for an expected release date in the past', async () => {
    const response = await post('PO-2026-000044/customs-hold', { ...hold, expected_release_date: '2020-01-01' });
    expect(response.status).toBe(400);
    expect((await response.json()).error.details[0].message).toBe('expected_release_date cannot be in the past');
  });

  it('returns 400 for a request without a body and for a wrong po_number', async () => {
    expect((await post('PO-2026-000044/customs-hold')).status).toBe(400);
    expect((await post('PO-1/customs-hold', hold)).status).toBe(400);
    expect(placeHold).not.toHaveBeenCalled();
  });

  it('passes on 409 when the shipment is already held', async () => {
    placeHold.mockRejectedValue(new AppError(409, 'INVALID_STATUS', 'Shipment ASN-000044 is already held in customs'));
    const response = await post('PO-2026-000044/customs-hold', hold);
    expect(response.status).toBe(409);
    expect((await response.json()).error.message).toBe('Shipment ASN-000044 is already held in customs');
  });
});

describe('POST /api/purchase-orders/{po_number}/customs-release (US-HK-10)', () => {
  it('releases the shipment', async () => {
    const released = { ...purchaseOrder, shipments: [{ ...shipment, status: 'in_transit', customsLocation: null, customsReleaseDate: null }] };
    release.mockResolvedValue({ purchaseOrder: released, controlTowerNotified: true });

    const response = await post('PO-2026-000044/customs-release');
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(release).toHaveBeenCalledWith('PO-2026-000044');
    expect(body.data.purchase_order.shipments[0]).toMatchObject({ status: 'in_transit', customs_location: null });
  });

  it('passes on 409 when the shipment is not held', async () => {
    release.mockRejectedValue(new AppError(409, 'INVALID_STATUS', 'Shipment ASN-000044 is not held in customs'));
    expect((await post('PO-2026-000044/customs-release')).status).toBe(409);
  });
});
