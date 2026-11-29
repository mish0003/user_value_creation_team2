import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors.js';

// Fake database and fake partners, so placeOrder can be tested on its own
const { db, partners, deliver } = vi.hoisted(() => ({
  db: {
    order: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    user: { upsert: vi.fn() },
    outboxMessage: { create: vi.fn() },
    $transaction: vi.fn(),
  },
  partners: { fetchProducts: vi.fn(), reserveStock: vi.fn(), releaseReservation: vi.fn() },
  deliver: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/partnerClients.js', () => partners);
vi.mock('../src/services/OutboxService.js', () => ({ outboxService: { deliver } }));
import { OrderService } from '../src/services/OrderService.js';

const service = new OrderService();
// Friday 27 November 2026, so the promised date is Friday 4 December
const NOW = new Date('2026-11-27T10:00:00Z');

const address = {
  recipient_name: 'Fiona de Vries', street: 'Edisonweg', house_number: '4',
  postal_code: '4382 NW', city: 'Vlissingen', country: 'NL',
};
const input = { sku: 'SKU02LW', quantity: 2, delivery_address: address };
const mug = { sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295, available_quantity: 40 };

function payloadOf(call: number) {
  return JSON.parse(db.outboxMessage.create.mock.calls[call][0].data.payload);
}

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  partners.fetchProducts.mockResolvedValue([mug]);
  partners.reserveStock.mockResolvedValue([{ line_number: 1, reservation_ref: 'RES-000881', sku: 'SKU02LW', quantity: 2 }]);
  db.order.findFirst.mockResolvedValue({ orderNumber: 'ORD-2026-000103' });
  db.user.upsert.mockResolvedValue({ id: 1 });
  db.order.create.mockImplementation(({ data }: { data: { orderNumber: string } }) => Promise.resolve({ id: 10, orderNumber: data.orderNumber, items: [] }));
  db.outboxMessage.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: db.outboxMessage.create.mock.calls.length, ...data }));
  deliver.mockResolvedValue([]);
});

describe('OrderService.placeOrder', () => {
  it('reserves the stock with the next order number', async () => {
    await service.placeOrder(input, NOW);
    expect(partners.reserveStock).toHaveBeenCalledWith('ORD-2026-000104', [{ line_number: 1, sku: 'SKU02LW', quantity: 2 }]);
  });

  it('stores the order for Fiona (B2C) with the warehouse price, the reservation and both dates', async () => {
    await service.placeOrder(input, NOW);

    expect(db.user.upsert).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'fiona@example.com' } }));
    const data = db.order.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      orderNumber: 'ORD-2026-000104', userId: 1, customerType: 'B2C', recipientName: 'Fiona de Vries', city: 'Vlissingen',
      promisedDeliveryDate: '2026-12-04', requiredDeliveryDate: '2026-12-04', createdAt: NOW,
    });
    expect(data.items.create).toEqual([{ lineNumber: 1, sku: 'SKU02LW', quantity: 2, unitPriceCents: 1295, reservationRef: 'RES-000881' }]);
  });

  it('keeps a required delivery date after the promised date', async () => {
    await service.placeOrder({ ...input, required_delivery_date: '2026-12-10' }, NOW);
    expect(db.order.create.mock.calls[0][0].data.requiredDeliveryDate).toBe('2026-12-10');
  });

  it('stores a print job for printing and order_created for the control tower, then sends them', async () => {
    const result = await service.placeOrder(input, NOW);

    expect(db.outboxMessage.create.mock.calls.map((c) => c[0].data.target)).toEqual(['printing', 'controltower']);

    const printJob = payloadOf(0);
    expect(printJob.meta).toMatchObject({ message_type: 'create_print_job', source: 'webshop', version: 1 });
    expect(printJob.data).toEqual({
      order_number: 'ORD-2026-000104', line_number: 1, sku: 'SKU02LW', product_type: 'Mug', size: 'L', quantity: 2,
      photo_url: null, text: null, delivery_address: address,
    });

    const orderCreated = payloadOf(1);
    expect(orderCreated.meta.message_type).toBe('order_created');
    expect(orderCreated.data).toEqual({
      order_number: 'ORD-2026-000104', customer_type: 'B2C',
      lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 2, unit_price_cents: 1295 }],
      delivery_address: address, required_delivery_date: '2026-12-04', promised_delivery_date: '2026-12-04',
    });

    expect(deliver).toHaveBeenCalledWith([expect.objectContaining({ id: 1 }), expect.objectContaining({ id: 2 })]);
    expect(result.order.orderNumber).toBe('ORD-2026-000104');
  });

  it('starts at 000001 when there are no orders this year', async () => {
    db.order.findFirst.mockResolvedValue(null);
    await service.placeOrder(input, NOW);
    expect(partners.reserveStock.mock.calls[0][0]).toBe('ORD-2026-000001');
  });

  it('rejects an unknown product without reserving anything', async () => {
    const error = await service.placeOrder({ ...input, sku: 'SKU99XX' }, NOW).catch((e) => e);
    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    expect(partners.reserveStock).not.toHaveBeenCalled();
  });

  it('rejects a required delivery date before the promised date', async () => {
    const error = await service.placeOrder({ ...input, required_delivery_date: '2026-12-01' }, NOW).catch((e) => e);
    expect(error).toMatchObject({ status: 400, details: [expect.objectContaining({ field: 'required_delivery_date' })] });
    expect(partners.reserveStock).not.toHaveBeenCalled();
  });

  it('on too little stock: sends rejected_demand, stores no order and passes the 409 on', async () => {
    const details = [{ sku: 'SKU02LW', requested: 2, available: 1 }];
    partners.reserveStock.mockRejectedValue(new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough stock for SKU02LW', details));

    const error = await service.placeOrder(input, NOW).catch((e) => e);

    expect(error).toMatchObject({ status: 409, code: 'INSUFFICIENT_STOCK', details });
    expect(db.order.create).not.toHaveBeenCalled();
    const call = db.outboxMessage.create.mock.calls[0][0].data;
    expect(call).toMatchObject({ target: 'controltower', messageType: 'rejected_demand' });
    expect(call.orderId).toBeUndefined();
    expect(payloadOf(0).data).toEqual({ customer_type: 'B2C', lines: [{ sku: 'SKU02LW', requested: 2, available: 1 }] });
    expect(deliver).toHaveBeenCalledTimes(1);
  });

  it('stores nothing and sends nothing when the warehouse is down', async () => {
    partners.reserveStock.mockRejectedValue(new AppError(502, 'WAREHOUSE_UNAVAILABLE', 'The warehouse could not be reached'));
    await expect(service.placeOrder(input, NOW)).rejects.toMatchObject({ status: 502 });
    expect(db.order.create).not.toHaveBeenCalled();
    expect(db.outboxMessage.create).not.toHaveBeenCalled();
  });

  it('releases the reservation when the order cannot be stored', async () => {
    db.$transaction.mockRejectedValue(new Error('disk full'));
    await expect(service.placeOrder(input, NOW)).rejects.toThrow('disk full');
    expect(partners.releaseReservation).toHaveBeenCalledWith('RES-000881');
    expect(deliver).not.toHaveBeenCalled();
  });
});
