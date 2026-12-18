import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError } from '../src/lib/errors.js';

// Fake database and fake partners, so the order service can be tested on its own
const { db, partners, deliver, photos } = vi.hoisted(() => ({
  photos: { notOwnedBy: vi.fn() },
  db: {
    order: { findMany: vi.fn(), create: vi.fn() },
    outboxMessage: { create: vi.fn() },
    $transaction: vi.fn(),
    $queryRaw: vi.fn(),
  },
  partners: { fetchProducts: vi.fn(), fetchAvailableQuantity: vi.fn(), reserveStock: vi.fn(), releaseReservation: vi.fn(), getControlTowerOrder: vi.fn() },
  deliver: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
vi.mock('../src/services/partnerClients.js', () => partners);
vi.mock('../src/services/OutboxService.js', () => ({ outboxService: { deliver } }));
vi.mock('../src/services/PhotoService.js', () => ({ photoService: photos }));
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
  phone: '+31 6 12345678',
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
  partners.fetchAvailableQuantity.mockImplementation((sku: string) => Promise.resolve(sku === 'SKU02LW' ? 40 : 5));
  partners.reserveStock.mockResolvedValue([
    { line_number: 1, reservation_ref: 'RES-000881', sku: 'SKU02LW', quantity: 2 },
    { line_number: 2, reservation_ref: 'RES-000882', sku: 'SKU07MB', quantity: 1 },
  ]);
  // The order number counter hands out 104 next
  db.$queryRaw.mockResolvedValue([{ last_number: 104 }]);
  db.order.create.mockImplementation(({ data }: { data: { orderNumber: string } }) => Promise.resolve({ id: 10, orderNumber: data.orderNumber, items: [] }));
  db.outboxMessage.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: db.outboxMessage.create.mock.calls.length, ...data }));
  deliver.mockResolvedValue([]);
  photos.notOwnedBy.mockResolvedValue(new Set());
});

describe('OrderService.getDeliveryDates (US-WS-07)', () => {
  it('promises 5 working days after today, and that is also the earliest required date', () => {
    expect(service.getDeliveryDates(NOW)).toEqual({ promisedDeliveryDate: '2026-12-04', earliestRequiredDeliveryDate: '2026-12-04' });
  });
});

describe('OrderService.reviewOrder (US-WS-07, US-WS-08)', () => {
  it('returns the numbered lines with their product details and both dates, without reserving anything', async () => {
    const review = await service.reviewOrder({ ...input, required_delivery_date: '2026-12-10' }, fiona, NOW);

    expect(review).toMatchObject({
      customerType: 'B2C', promisedDeliveryDate: '2026-12-04', requiredDeliveryDate: '2026-12-10',
      lines: [
        { line_number: 1, sku: 'SKU02LW', quantity: 2, product: mug },
        { line_number: 2, sku: 'SKU07MB', quantity: 1, product: shirt },
      ],
    });
    expect(partners.fetchAvailableQuantity).toHaveBeenCalledWith('SKU02LW', 2);
    expect(partners.reserveStock).not.toHaveBeenCalled();
    expect(db.order.create).not.toHaveBeenCalled();
  });

  it('checks the stock per product: the same product on two lines counts together', async () => {
    await service.reviewOrder({ ...input, lines: [{ sku: 'SKU07MB', quantity: 3 }, { sku: 'SKU07MB', quantity: 2 }] }, fiona, NOW);
    expect(partners.fetchAvailableQuantity).toHaveBeenCalledTimes(1);
    expect(partners.fetchAvailableQuantity).toHaveBeenCalledWith('SKU07MB', 5);
  });

  it('rejects too much before confirming: 409 with the available quantity, rejected_demand, nothing stored', async () => {
    const error = await service.reviewOrder({ ...input, lines: [{ sku: 'SKU07MB', quantity: 8 }] }, fiona, NOW).catch((e) => e);

    expect(error).toMatchObject({ status: 409, code: 'INSUFFICIENT_STOCK', details: [{ sku: 'SKU07MB', requested: 8, available: 5 }] });
    expect(db.order.create).not.toHaveBeenCalled();
    expect(db.outboxMessage.create.mock.calls[0][0].data).toMatchObject({ target: 'controltower', messageType: 'rejected_demand' });
    expect(payloadOf(0).data).toEqual({ customer_type: 'B2C', lines: [{ sku: 'SKU07MB', requested: 8, available: 5 }] });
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
      contactPhone: '+31 6 12345678', promisedDeliveryDate: '2026-12-04', requiredDeliveryDate: '2026-12-04', createdAt: NOW,
    });
    expect(data.items.create).toEqual([
      { lineNumber: 1, sku: 'SKU02LW', quantity: 2, unitPriceCents: 1295, reservationRef: 'RES-000881', photoPath: null, personalisationText: null },
      { lineNumber: 2, sku: 'SKU07MB', quantity: 1, unitPriceCents: 1995, reservationRef: 'RES-000882', photoPath: null, personalisationText: null },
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
      order_number: 'ORD-2026-000104', customer_type: 'B2C', company_name: null,
      contact: { name: 'Fiona de Vries', email: 'fiona@example.com', phone: '+31 6 12345678' },
      lines: [
        { line_number: 1, sku: 'SKU02LW', quantity: 2, unit_price_cents: 1295 },
        { line_number: 2, sku: 'SKU07MB', quantity: 1, unit_price_cents: 1995 },
      ],
      delivery_address: address, required_delivery_date: '2026-12-04', promised_delivery_date: '2026-12-04',
    });

    expect(deliver).toHaveBeenCalledWith([expect.objectContaining({ id: 1 }), expect.objectContaining({ id: 2 }), expect.objectContaining({ id: 3 })]);
    expect(result.order.orderNumber).toBe('ORD-2026-000104');
  });

  it('takes the order number from the counter of the order year', async () => {
    db.$queryRaw.mockResolvedValue([{ last_number: 1n }]);
    await service.placeOrder(input, fiona, NOW);
    expect(partners.reserveStock.mock.calls[0][0]).toBe('ORD-2026-000001');
    expect(db.$queryRaw.mock.calls[0]).toContain(2026);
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

describe('OrderService.placeOrder: stock taken in the meantime (US-WS-09)', () => {
  it('answers "No longer available", sends rejected_demand and stores no order', async () => {
    const details = [{ sku: 'SKU07MB', requested: 1, available: 0 }];
    partners.reserveStock.mockRejectedValue(new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough stock for SKU07MB', details));

    const error = await service.placeOrder(input, fiona, NOW).catch((e) => e);

    expect(error).toMatchObject({ status: 409, code: 'INSUFFICIENT_STOCK', message: 'No longer available', details });
    expect(db.order.create).not.toHaveBeenCalled();
    const call = db.outboxMessage.create.mock.calls[0][0].data;
    expect(call).toMatchObject({ target: 'controltower', messageType: 'rejected_demand' });
    expect(call.orderId).toBeUndefined();
    expect(payloadOf(0).data).toEqual({ customer_type: 'B2C', lines: details });
    expect(deliver).toHaveBeenCalledTimes(1);
  });
});

describe('OrderService: business accounts (US-WS-06)', () => {
  it('places the order as B2B with the company name of the account', async () => {
    await service.placeOrder(input, zeelandEvents, NOW);

    expect(db.order.create.mock.calls[0][0].data).toMatchObject({ userId: 2, customerType: 'B2B' });
    expect(payloadOf(2).data).toMatchObject({ customer_type: 'B2B', company_name: 'Zeeland Events' });
  });

  it('accepts any quantity for a business account, as long as the stock is there', async () => {
    partners.fetchAvailableQuantity.mockResolvedValue(5000);
    const bulk = { ...input, lines: [{ sku: 'SKU02LW', quantity: 2500 }] };

    await expect(service.reviewOrder(bulk, zeelandEvents, NOW)).resolves.toMatchObject({ customerType: 'B2B' });
    await service.placeOrder(bulk, zeelandEvents, NOW);
    expect(partners.reserveStock).toHaveBeenCalledWith('ORD-2026-000104', [{ line_number: 1, sku: 'SKU02LW', quantity: 2500 }]);
  });

  it('accepts more than 1000 for a personal account too, as long as the stock is there', async () => {
    partners.fetchAvailableQuantity.mockResolvedValue(5000);
    const bulk = { ...input, lines: [{ sku: 'SKU02LW', quantity: 2500 }] };

    await expect(service.reviewOrder(bulk, fiona, NOW)).resolves.toMatchObject({ customerType: 'B2C' });
    await service.placeOrder(bulk, fiona, NOW);
    expect(partners.reserveStock).toHaveBeenCalledWith('ORD-2026-000104', [{ line_number: 1, sku: 'SKU02LW', quantity: 2500 }]);
  });

  it('reports rejected_demand with the customer type B2B', async () => {
    partners.reserveStock.mockRejectedValue(new AppError(409, 'INSUFFICIENT_STOCK', 'Not enough stock', [{ sku: 'SKU02LW', requested: 2, available: 0 }]));
    await service.placeOrder(input, zeelandEvents, NOW).catch(() => undefined);
    expect(payloadOf(0).data.customer_type).toBe('B2B');
  });
});

describe('OrderService: personalisation (US-WS-05, US-WS-14)', () => {
  const photo = '3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e.jpg';
  const personalised = {
    ...input,
    lines: [
      { sku: 'SKU02LW', quantity: 2, photo_file: photo, text: '  Happy birthday Mia!  ' },
      { sku: 'SKU07MB', quantity: 1, text: '   ' },
    ],
  };

  it('stores the photo and the text per order line; a blank text counts as no text', async () => {
    await service.placeOrder(personalised, fiona, NOW);

    const items = db.order.create.mock.calls[0][0].data.items.create;
    expect(items[0]).toMatchObject({ photoPath: photo, personalisationText: 'Happy birthday Mia!' });
    expect(items[1]).toMatchObject({ photoPath: null, personalisationText: null });
  });

  it('sends the photo address and the text in the print job; a line without them still goes to printing', async () => {
    vi.stubEnv('PHOTO_BASE_URL', 'http://webshop:3001/api/uploads');
    await service.placeOrder(personalised, fiona, NOW);
    vi.unstubAllEnvs();

    expect(payloadOf(0).data).toMatchObject({
      order_number: 'ORD-2026-000104', line_number: 1, sku: 'SKU02LW',
      photo_url: `http://webshop:3001/api/uploads/${photo}`, text: 'Happy birthday Mia!',
    });
    expect(payloadOf(1).data).toMatchObject({ line_number: 2, photo_url: null, text: null });
  });

  it('shows the photo and text in the review', async () => {
    const review = await service.reviewOrder(personalised, fiona, NOW);
    expect(review.lines.map((l) => [l.photoFile, l.text])).toEqual([[photo, 'Happy birthday Mia!'], [null, null]]);
  });

  it('refuses a photo the customer did not upload, naming its line, and reserves nothing', async () => {
    photos.notOwnedBy.mockResolvedValue(new Set([photo]));

    const error = await service.placeOrder(personalised, fiona, NOW).catch((e) => e);

    expect(photos.notOwnedBy).toHaveBeenCalledWith([photo], fiona);
    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', details: [{ field: 'lines.0.photo_file', message: 'Upload this photo again' }] });
    expect(partners.reserveStock).not.toHaveBeenCalled();
  });
});

describe('OrderService: my orders (US-WS-10)', () => {
  it('only asks the database for the orders of this customer', async () => {
    db.order.findMany.mockResolvedValue([]);
    await service.getCustomerOrders(fiona);
    await service.getCustomerOrders(fiona, 'ORD-2026-000101');

    expect(db.order.findMany.mock.calls[0][0].where).toEqual({ userId: 1 });
    expect(db.order.findMany.mock.calls[1][0].where).toEqual({ userId: 1, orderNumber: 'ORD-2026-000101' });
  });

  it('gets the status of every order from the control tower', async () => {
    const tracking = { order_number: 'ORD-2026-000101', status: 'in_transit', open_exceptions: [], promised_delivery_date: '2026-12-02' };
    partners.getControlTowerOrder.mockImplementation((orderNumber: string) => Promise.resolve(orderNumber === 'ORD-2026-000101' ? tracking : null));

    const result = await service.getTracking(['ORD-2026-000101', 'ORD-2026-000104']);

    expect(result.get('ORD-2026-000101')).toEqual({ available: true, tracking });
    // The control tower does not know this order (yet)
    expect(result.get('ORD-2026-000104')).toEqual({ available: true, tracking: null });
  });

  it('marks the status as not available when the control tower is down', async () => {
    partners.getControlTowerOrder.mockRejectedValue(new AppError(502, 'CONTROLTOWER_UNAVAILABLE', 'down'));
    const result = await service.getTracking(['ORD-2026-000101']);
    expect(result.get('ORD-2026-000101')).toEqual({ available: false, tracking: null });
  });
});
