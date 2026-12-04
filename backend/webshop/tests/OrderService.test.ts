import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors.js';

// Fake database and fake partners, so the order service can be tested on its own
const { db, partners, deliver } = vi.hoisted(() => ({
  db: {
    order: { findMany: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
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
// US-WS-04: one order with two products, each with its own quantity
const input = {
  lines: [{ sku: 'SKU02LW', quantity: 2 }, { sku: 'SKU07MB', quantity: 1 }],
  delivery_address: address,
};
// The logged-in customers: a personal account orders B2C, a business account B2B
const fiona = { id: 1, email: 'fiona@example.com', firstName: 'Fiona', lastName: 'de Vries', accountType: 'personal', companyName: null };
const zeelandEvents = { id: 2, email: 'orders@zeelandevents.example', firstName: 'Jan', lastName: 'Bakker', accountType: 'business', companyName: 'Zeeland Events' };
const mug = { sku: 'SKU02LW', name: 'Mug', size: 'L', colour: 'White', unit_price_cents: 1295, available_quantity: 40 };
const shirt = { sku: 'SKU07MB', name: 'T-shirt', size: 'M', colour: 'Black', unit_price_cents: 1995, available_quantity: 5 };

function payloadOf(call: number) {
  return JSON.parse(db.outboxMessage.create.mock.calls[call][0].data.payload);
}

beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((fn: (tx: typeof db) => unknown) => fn(db));
  partners.fetchProducts.mockResolvedValue([mug, shirt]);
  partners.reserveStock.mockResolvedValue([
    { line_number: 1, reservation_ref: 'RES-000881', sku: 'SKU02LW', quantity: 2 },
    { line_number: 2, reservation_ref: 'RES-000882', sku: 'SKU07MB', quantity: 1 },
  ]);
  db.order.findFirst.mockResolvedValue({ orderNumber: 'ORD-2026-000103' });
  db.order.create.mockImplementation(({ data }: { data: { orderNumber: string } }) => Promise.resolve({ id: 10, orderNumber: data.orderNumber, items: [] }));
  db.outboxMessage.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: db.outboxMessage.create.mock.calls.length, ...data }));
  deliver.mockResolvedValue([]);
});

describe('OrderService.getDeliveryDates (US-WS-07)', () => {
  it('promises 5 working days after today, and that is also the earliest required date', () => {
    expect(service.getDeliveryDates(NOW)).toEqual({ promisedDeliveryDate: '2026-12-04', earliestRequiredDeliveryDate: '2026-12-04' });
  });
});

describe('OrderService.reviewOrder (US-WS-07)', () => {
  it('returns the numbered lines with their product details and both dates, without reserving anything', async () => {
    const review = await service.reviewOrder({ ...input, required_delivery_date: '2026-12-10' }, fiona, NOW);

    expect(review).toMatchObject({
      customerType: 'B2C', promisedDeliveryDate: '2026-12-04', requiredDeliveryDate: '2026-12-10',
      lines: [
        { line_number: 1, sku: 'SKU02LW', quantity: 2, product: mug },
        { line_number: 2, sku: 'SKU07MB', quantity: 1, product: shirt },
      ],
    });
    expect(partners.reserveStock).not.toHaveBeenCalled();
    expect(db.order.create).not.toHaveBeenCalled();
    expect(db.outboxMessage.create).not.toHaveBeenCalled();
  });

  it('rejects an unknown product, naming its line', async () => {
    const error = await service.reviewOrder({ ...input, lines: [{ sku: 'SKU99XX', quantity: 1 }] }, fiona, NOW).catch((e) => e);
    expect(error).toMatchObject({ status: 400, details: [{ field: 'lines.0.sku', message: 'Product SKU99XX does not exist' }] });
  });

  it('rejects a required delivery date before the promised date', async () => {
    const error = await service.reviewOrder({ ...input, required_delivery_date: '2026-12-01' }, fiona, NOW).catch((e) => e);
    expect(error).toMatchObject({ status: 400, details: [expect.objectContaining({ field: 'required_delivery_date' })] });
  });
});

describe('OrderService.placeOrder (US-WS-04)', () => {
  it('reserves all lines together with the next order number', async () => {
    await service.placeOrder(input, fiona, NOW);
    expect(partners.reserveStock).toHaveBeenCalledWith('ORD-2026-000104', [
      { line_number: 1, sku: 'SKU02LW', quantity: 2 },
      { line_number: 2, sku: 'SKU07MB', quantity: 1 },
    ]);
  });

  it('stores every line with the warehouse price and its own reservation, plus both dates', async () => {
    await service.placeOrder(input, fiona, NOW);

    const data = db.order.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      orderNumber: 'ORD-2026-000104', userId: 1, customerType: 'B2C', recipientName: 'Fiona de Vries', city: 'Vlissingen',
      promisedDeliveryDate: '2026-12-04', requiredDeliveryDate: '2026-12-04', createdAt: NOW,
    });
    expect(data.items.create).toEqual([
      { lineNumber: 1, sku: 'SKU02LW', quantity: 2, unitPriceCents: 1295, reservationRef: 'RES-000881' },
      { lineNumber: 2, sku: 'SKU07MB', quantity: 1, unitPriceCents: 1995, reservationRef: 'RES-000882' },
    ]);
  });

  it('keeps a required delivery date after the promised date', async () => {
    await service.placeOrder({ ...input, required_delivery_date: '2026-12-10' }, fiona, NOW);
    expect(db.order.create.mock.calls[0][0].data.requiredDeliveryDate).toBe('2026-12-10');
  });

  it('stores one print job per line and one order_created with every line, then sends them', async () => {
    const result = await service.placeOrder(input, fiona, NOW);

    expect(db.outboxMessage.create.mock.calls.map((c) => c[0].data.target)).toEqual(['printing', 'printing', 'controltower']);

    expect(payloadOf(0).meta).toMatchObject({ message_type: 'create_print_job', source: 'webshop', version: 1 });
    expect(payloadOf(0).data).toEqual({
      order_number: 'ORD-2026-000104', line_number: 1, sku: 'SKU02LW', product_type: 'Mug', size: 'L', quantity: 2,
      photo_url: null, text: null, delivery_address: address,
    });
    expect(payloadOf(1).data).toMatchObject({ line_number: 2, sku: 'SKU07MB', product_type: 'T-shirt', size: 'M', quantity: 1 });

    const orderCreated = payloadOf(2);
    expect(orderCreated.meta.message_type).toBe('order_created');
    expect(orderCreated.data).toEqual({
      order_number: 'ORD-2026-000104', customer_type: 'B2C',
      lines: [
        { line_number: 1, sku: 'SKU02LW', quantity: 2, unit_price_cents: 1295 },
        { line_number: 2, sku: 'SKU07MB', quantity: 1, unit_price_cents: 1995 },
      ],
      delivery_address: address, required_delivery_date: '2026-12-04', promised_delivery_date: '2026-12-04',
    });

    expect(deliver).toHaveBeenCalledWith([expect.objectContaining({ id: 1 }), expect.objectContaining({ id: 2 }), expect.objectContaining({ id: 3 })]);
    expect(result.order.orderNumber).toBe('ORD-2026-000104');
  });

  it('starts at 000001 when there are no orders this year', async () => {
    db.order.findFirst.mockResolvedValue(null);
    await service.placeOrder(input, fiona, NOW);
    expect(partners.reserveStock.mock.calls[0][0]).toBe('ORD-2026-000001');
  });

  it('rejects an unknown product, naming its line, without reserving anything', async () => {
    const error = await service.placeOrder({ ...input, lines: [...input.lines, { sku: 'SKU99XX', quantity: 1 }] }, fiona, NOW).catch((e) => e);
    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', details: [{ field: 'lines.2.sku', message: 'Product SKU99XX does not exist' }] });
    expect(partners.reserveStock).not.toHaveBeenCalled();
  });

  it('rejects a required delivery date before the promised date', async () => {
    const error = await service.placeOrder({ ...input, required_delivery_date: '2026-12-01' }, fiona, NOW).catch((e) => e);
    expect(error).toMatchObject({ status: 400, details: [expect.objectContaining({ field: 'required_delivery_date' })] });
    expect(partners.reserveStock).not.toHaveBeenCalled();
  });

  it('stores nothing and sends nothing when the warehouse is down', async () => {
    partners.reserveStock.mockRejectedValue(new AppError(502, 'WAREHOUSE_UNAVAILABLE', 'The warehouse could not be reached'));
    await expect(service.placeOrder(input, fiona, NOW)).rejects.toMatchObject({ status: 502 });
    expect(db.order.create).not.toHaveBeenCalled();
    expect(db.outboxMessage.create).not.toHaveBeenCalled();
  });

  it('releases every reservation when the order cannot be stored', async () => {
    db.$transaction.mockRejectedValue(new Error('disk full'));
    await expect(service.placeOrder(input, fiona, NOW)).rejects.toThrow('disk full');
    expect(partners.releaseReservation).toHaveBeenCalledWith('RES-000881');
    expect(partners.releaseReservation).toHaveBeenCalledWith('RES-000882');
    expect(deliver).not.toHaveBeenCalled();
  });
});

describe('OrderService.placeOrder: too little stock', () => {
  it('sends rejected_demand, stores no order and passes the 409 with the available quantity on', async () => {
    const details = [{ sku: 'SKU07MB', requested: 1, available: 0 }];
    partners.reserveStock.mockRejectedValue(new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough stock for SKU07MB', details));

    const error = await service.placeOrder(input, fiona, NOW).catch((e) => e);

    expect(error).toMatchObject({ status: 409, code: 'INSUFFICIENT_STOCK', details });
    expect(db.order.create).not.toHaveBeenCalled();
    const call = db.outboxMessage.create.mock.calls[0][0].data;
    expect(call).toMatchObject({ target: 'controltower', messageType: 'rejected_demand' });
    expect(call.orderId).toBeUndefined();
    expect(payloadOf(0).data).toEqual({ customer_type: 'B2C', lines: details });
    expect(deliver).toHaveBeenCalledTimes(1);
  });
});

describe('OrderService: business accounts', () => {
  it('places the order of a business account as B2B', async () => {
    await service.placeOrder(input, zeelandEvents, NOW);

    expect(db.order.create.mock.calls[0][0].data).toMatchObject({ userId: 2, customerType: 'B2B' });
    expect(payloadOf(2).data.customer_type).toBe('B2B');
  });

  it('reports rejected_demand with the customer type B2B', async () => {
    partners.reserveStock.mockRejectedValue(new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough stock', [{ sku: 'SKU02LW', requested: 2, available: 0 }]));
    await service.placeOrder(input, zeelandEvents, NOW).catch(() => undefined);
    expect(payloadOf(0).data.customer_type).toBe('B2B');
  });
});
