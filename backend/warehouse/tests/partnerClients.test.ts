import { describe, it, expect, vi, afterEach } from 'vitest';
import { sendBlanksShipmentBooking, sendGoodsReceivedEvent, sendLowStockEvent, sendLowStockResolvedEvent, sendSentToPrintEvent } from '../src/services/partnerClients.js';

// Replace fetch with a fake that answers like a partner service and remembers what we sent
function fakeFetch(status: number, answer: object | null) {
  const fetchMock = vi.fn().mockResolvedValue(new Response(answer ? JSON.stringify(answer) : null, { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

// What our code sent in the last fetch call, as an object
function sentBody(fetchMock: ReturnType<typeof vi.fn>) {
  return JSON.parse(fetchMock.mock.calls[0][1].body);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sendBlanksShipmentBooking', () => {
  const booking = {
    order_number: 'ORD-2026-000101',
    leg: 'warehouse_to_printing' as const,
    product_type: 'Mug',
    size: 'L',
    weight_kg: 0.9,
  };

  it('books the blanks at DHL in the contract format (contracts.md 5.3) and returns the shipment id', async () => {
    const fetchMock = fakeFetch(201, { data: { shipment_id: 'SHP-000312', leg: 'warehouse_to_printing', status: 'booked' } });

    const shipmentId = await sendBlanksShipmentBooking(booking);

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3005/api/bookings');
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    const body = sentBody(fetchMock);
    expect(body.meta.message_type).toBe('create_booking');
    expect(body.meta.source).toBe('warehouse');
    expect(body.data).toEqual(booking);
    expect(shipmentId).toBe('SHP-000312');
  });

  it('throws with the status and the DHL message when DHL refuses the booking', async () => {
    fakeFetch(400, { error: { code: 'VALIDATION_ERROR', message: 'weight_kg is required' } });

    await expect(sendBlanksShipmentBooking(booking)).rejects.toThrow('400 weight_kg is required');
  });

  it('throws when DHL cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));

    await expect(sendBlanksShipmentBooking(booking)).rejects.toThrow('fetch failed');
  });
});

describe('sendSentToPrintEvent', () => {
  it('sends the sent_to_print event to the control tower (contracts.md 6)', async () => {
    const fetchMock = fakeFetch(202, { data: { event_id: 1 } });

    await sendSentToPrintEvent('ORD-2026-000101');

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3006/api/events');
    const body = sentBody(fetchMock);
    expect(body.meta.message_type).toBe('sent_to_print');
    expect(body.data).toEqual({ order_number: 'ORD-2026-000101' });
  });

  it('throws on an error answer without a JSON body', async () => {
    fakeFetch(500, null);

    await expect(sendSentToPrintEvent('ORD-2026-000101')).rejects.toThrow('500');
  });
});

describe('sendLowStockEvent', () => {
  it('sends low_stock to the control tower with the fields of US-CT-03', async () => {
    const fetchMock = fakeFetch(202, { data: { event_id: 2 } });

    await sendLowStockEvent({ sku: 'SKU02LW', available_quantity: 19, reorder_point: 20, reorder_quantity: 200 });

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3006/api/events');
    const body = sentBody(fetchMock);
    expect(body.meta.message_type).toBe('low_stock');
    expect(body.meta.source).toBe('warehouse');
    expect(body.data).toEqual({ sku: 'SKU02LW', available_quantity: 19, reorder_point: 20, reorder_quantity: 200 });
  });

  it('throws when the control tower refuses the message', async () => {
    fakeFetch(400, { error: { code: 'VALIDATION_ERROR', message: 'Unknown event type' } });

    await expect(sendLowStockEvent({ sku: 'SKU02LW', available_quantity: 19, reorder_point: 20, reorder_quantity: 200 }))
      .rejects.toThrow('400 Unknown event type');
  });
});

describe('sendGoodsReceivedEvent', () => {
  const receipt = {
    po_number: 'PO-2026-000046',
    lines: [{ line_number: 1, sku: 'SKU03MP', quantity: 150 }],
    received_at: '2026-12-02T10:30:00.000Z',
  };

  it('sends goods_received to the control tower with the fields of US-CT-03', async () => {
    const fetchMock = fakeFetch(202, { data: { event_id: 3 } });

    await sendGoodsReceivedEvent(receipt);

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3006/api/events');
    const body = sentBody(fetchMock);
    expect(body.meta.message_type).toBe('goods_received');
    expect(body.meta.source).toBe('warehouse');
    expect(body.data).toEqual(receipt);
  });

  it('throws when the control tower cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('fetch failed')));

    await expect(sendGoodsReceivedEvent(receipt)).rejects.toThrow('fetch failed');
  });
});

describe('sendLowStockResolvedEvent', () => {
  it('sends low_stock_resolved to the control tower with the SKU, available stock and reorder point', async () => {
    const fetchMock = fakeFetch(202, { data: { event_id: 4 } });

    await sendLowStockResolvedEvent({ sku: 'SKU02LW', available_quantity: 38, reorder_point: 20 });

    expect(fetchMock.mock.calls[0][0]).toBe('http://localhost:3006/api/events');
    const body = sentBody(fetchMock);
    expect(body.meta.message_type).toBe('low_stock_resolved');
    expect(body.meta.source).toBe('warehouse');
    expect(body.data).toEqual({ sku: 'SKU02LW', available_quantity: 38, reorder_point: 20 });
  });
});
