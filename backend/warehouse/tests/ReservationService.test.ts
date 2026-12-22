import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake database and fake partners, so the test needs no SQLite, no printing and no control tower.
// $transaction runs the callback with the same fake "tx", like Prisma does with the real database.
// vi.hoisted makes the fakes exist before vi.mock runs.
const { tx, deliver } = vi.hoisted(() => ({
  tx: {
    reservation: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findUnique: vi.fn(),
      aggregate: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    inventory: { findMany: vi.fn(), update: vi.fn() },
    stockMovement: { create: vi.fn() },
    outboxMessage: { create: vi.fn() },
  },
  deliver: vi.fn(),
}));
vi.mock('../src/lib/prisma.js', () => ({
  prisma: { ...tx, $transaction: vi.fn(async (callback: (t: typeof tx) => unknown) => callback(tx)) },
}));
vi.mock('../src/services/OutboxService.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/OutboxService.js')>()),
  outboxService: { deliver },
}));

import { ReservationService } from '../src/services/ReservationService.js';
import { deliversAll, failsFor, savedData, savesOutboxRows } from './fakeOutbox.js';

const service = new ReservationService();

// Mugs: 40 on hand, 34 reserved -> 6 available. Stuffed animals: 25 available.
const mug = { id: 3, sku: 'SKU02LW', productName: 'Mug', size: 'L', weightGrams: 450, quantityOnHand: 40, quantityReserved: 34, onProductList: true };
const animal = { id: 2, sku: 'SKU01MW', quantityOnHand: 25, quantityReserved: 0, onProductList: true };

beforeEach(() => {
  vi.clearAllMocks();
  tx.reservation.findFirst.mockResolvedValue(null);
  tx.inventory.findMany.mockResolvedValue([mug, animal]);
  tx.reservation.aggregate.mockResolvedValue({ _max: { id: 10 } });
  // create() returns the new row with its SKU, like Prisma does with include
  tx.reservation.create.mockImplementation(async ({ data }) => ({
    ...data,
    stock: { sku: data.stockId === mug.id ? 'SKU02LW' : 'SKU01MW' },
  }));
  tx.outboxMessage.create.mockImplementation(savesOutboxRows());
  deliver.mockImplementation(deliversAll());
});

describe('reserveOrder', () => {
  it('reserves every line and raises quantity_reserved', async () => {
    const reservations = await service.reserveOrder('ORD-2026-000200', [
      { line_number: 1, sku: 'SKU02LW', quantity: 6 },
      { line_number: 2, sku: 'SKU01MW', quantity: 1 },
    ]);

    expect(reservations.map((row) => row.reservationRef)).toEqual(['RES-000011', 'RES-000012']);
    expect(tx.inventory.update).toHaveBeenCalledWith({ where: { id: mug.id }, data: { quantityReserved: { increment: 6 } } });
    expect(tx.inventory.update).toHaveBeenCalledWith({ where: { id: animal.id }, data: { quantityReserved: { increment: 1 } } });
  });

  // No split orders: one short SKU rejects the whole order
  it('reserves nothing when one SKU is short, with 409 INSUFFICIENT_STOCK', async () => {
    const call = service.reserveOrder('ORD-2026-000200', [
      { line_number: 1, sku: 'SKU02LW', quantity: 7 }, // only 6 available
      { line_number: 2, sku: 'SKU01MW', quantity: 1 }, // would fit on its own
    ]);

    await expect(call).rejects.toMatchObject({
      status: 409,
      code: 'INSUFFICIENT_STOCK',
      details: [{ sku: 'SKU02LW', requested: 7, available: 6 }],
    });
    expect(tx.reservation.create).not.toHaveBeenCalled();
    expect(tx.inventory.update).not.toHaveBeenCalled();
  });

  it('refuses an order that already has reservations with 409 DUPLICATE', async () => {
    tx.reservation.findFirst.mockResolvedValue({ id: 1, orderNumber: 'ORD-2026-000101' });

    await expect(service.reserveOrder('ORD-2026-000101', [{ line_number: 1, sku: 'SKU02LW', quantity: 1 }]))
      .rejects.toMatchObject({ status: 409, code: 'DUPLICATE' });
  });

  it('refuses an unknown SKU with 400 and the line it is on', async () => {
    const call = service.reserveOrder('ORD-2026-000200', [
      { line_number: 1, sku: 'SKU02LW', quantity: 1 },
      { line_number: 2, sku: 'SKU99XX', quantity: 1 },
    ]);

    await expect(call).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      details: [{ field: 'data.lines.1.sku', message: 'SKU SKU99XX is not on the product list' }],
    });
  });

  // B4 / WH-01: a SKU that exists in the stock table but is not on the product list cannot be reserved
  it('refuses a SKU that is not on the product list, and reserves nothing', async () => {
    tx.inventory.findMany.mockResolvedValue([mug, { id: 9, sku: 'SKU09XX', quantityOnHand: 50, quantityReserved: 0, onProductList: false }]);

    const call = service.reserveOrder('ORD-2026-000200', [
      { line_number: 1, sku: 'SKU02LW', quantity: 1 },
      { line_number: 2, sku: 'SKU09XX', quantity: 1 },
    ]);

    await expect(call).rejects.toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      details: [{ field: 'data.lines.1.sku', message: 'SKU SKU09XX is not on the product list' }],
    });
    expect(tx.reservation.create).not.toHaveBeenCalled();
  });
});

describe('releaseReservation', () => {
  it('releases a reserved line and lowers quantity_reserved', async () => {
    tx.reservation.findUnique.mockResolvedValue({ id: 5, stockId: mug.id, quantity: 2, status: 'reserved' });

    const stockId = await service.releaseReservation('RES-000005');

    expect(stockId).toBe(mug.id); // the low-stock check runs for this SKU
    expect(tx.reservation.update).toHaveBeenCalledWith({ where: { id: 5 }, data: { status: 'released' } });
    expect(tx.inventory.update).toHaveBeenCalledWith({ where: { id: mug.id }, data: { quantityReserved: { decrement: 2 } } });
  });

  it('does nothing when the line was already released', async () => {
    tx.reservation.findUnique.mockResolvedValue({ id: 5, stockId: mug.id, quantity: 2, status: 'released' });

    expect(await service.releaseReservation('RES-000005')).toBeNull();

    expect(tx.inventory.update).not.toHaveBeenCalled();
  });

  it('refuses blanks that were already sent to print with 409 INVALID_STATUS', async () => {
    tx.reservation.findUnique.mockResolvedValue({ id: 5, stockId: mug.id, quantity: 2, status: 'picked' });

    await expect(service.releaseReservation('RES-000005')).rejects.toMatchObject({ status: 409, code: 'INVALID_STATUS' });
    expect(tx.inventory.update).not.toHaveBeenCalled();
  });

  it('returns 404 NOT_FOUND for an unknown reservation', async () => {
    tx.reservation.findUnique.mockResolvedValue(null);

    await expect(service.releaseReservation('RES-999999')).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});

describe('sendOrderToPrint', () => {
  const reservedLine = { id: 1, stockId: mug.id, quantity: 2, status: 'reserved' };

  it('picks the reserved lines, writes a SHIPMENT movement, books DHL and tells the control tower', async () => {
    tx.reservation.findMany
      .mockResolvedValueOnce([reservedLine]) // the lines of the order
      .mockResolvedValueOnce([{ ...reservedLine, status: 'picked' }]); // the lines after picking

    const result = await service.sendOrderToPrint('ORD-2026-000101', 'Jan de Vries');

    expect(tx.reservation.update).toHaveBeenCalledWith({ where: { id: 1 }, data: { status: 'picked' } });
    // The blanks leave the warehouse: on hand and reserved go down by the same amount
    expect(tx.inventory.update).toHaveBeenCalledWith({
      where: { id: mug.id },
      data: { quantityOnHand: { decrement: 2 }, quantityReserved: { decrement: 2 } },
    });
    expect(tx.stockMovement.create).toHaveBeenCalledWith({
      data: { stockId: mug.id, movementType: 'SHIPMENT', quantityChange: -2, orderNumber: 'ORD-2026-000101', operatorId: 'Jan de Vries' },
    });
    // One DHL booking for the order's blanks, from the warehouse to printing; DHL tells printing when they arrive
    // Both messages are saved in the outbox in the same transaction, then sent (S3-13)
    expect(savedData(tx.outboxMessage.create, 'create_booking')).toEqual([{
      order_number: 'ORD-2026-000101',
      leg: 'warehouse_to_printing',
      product_type: 'Mug',
      size: 'L',
      weight_kg: 0.9, // 2 mugs of 450 g; no addresses: DHL knows them for this leg
    }]);
    expect(savedData(tx.outboxMessage.create, 'sent_to_print')).toEqual([{ order_number: 'ORD-2026-000101' }]);
    expect(tx.outboxMessage.create.mock.calls.map(([arg]) => arg.data.target)).toEqual(['dhl', 'controltower']);
    expect(result).toMatchObject({ dhlBooked: true, dhlShipmentId: 'SHP-000312', dhlRetrying: false, controlTowerNotified: true });
  });

  // The blanks are physically picked, so the change stays even when a partner is down
  it('keeps the blanks picked, and the booking in the outbox, when DHL cannot be reached', async () => {
    tx.reservation.findMany.mockResolvedValueOnce([reservedLine]).mockResolvedValueOnce([]);
    deliver.mockImplementation(failsFor('fetch failed', 'dhl'));

    const result = await service.sendOrderToPrint('ORD-2026-000101', null);

    expect(tx.stockMovement.create).toHaveBeenCalled();
    expect(result).toMatchObject({
      dhlBooked: false,
      dhlError: 'fetch failed',
      dhlRetrying: true, // the outbox keeps sending the booking
      controlTowerNotified: true, // the control tower is still told
    });
  });

  // DHL refuses a booking without a weight, so an unknown weight is reported instead of guessed
  it('does not book DHL when a product has no weight, and says why', async () => {
    tx.reservation.findMany.mockResolvedValueOnce([reservedLine]).mockResolvedValueOnce([]);
    tx.inventory.findMany.mockResolvedValue([{ ...mug, weightGrams: 0 }]);

    const result = await service.sendOrderToPrint('ORD-2026-000101', null);

    expect(savedData(tx.outboxMessage.create, 'create_booking')).toEqual([]);
    expect(savedData(tx.outboxMessage.create, 'sent_to_print')).toHaveLength(1);
    expect(result).toMatchObject({
      dhlBooked: false,
      dhlError: 'the weight of a product in this order is not set',
      dhlRetrying: false, // nothing to retry: there is no booking
    });
  });

  it('refuses an order that was already sent to print with 409 DUPLICATE', async () => {
    tx.reservation.findMany.mockResolvedValueOnce([{ ...reservedLine, status: 'picked' }]);

    await expect(service.sendOrderToPrint('ORD-2026-000102', null)).rejects.toMatchObject({ status: 409, code: 'DUPLICATE' });
    expect(tx.outboxMessage.create).not.toHaveBeenCalled();
  });

  it('returns 404 NOT_FOUND for an order without reservations', async () => {
    tx.reservation.findMany.mockResolvedValueOnce([]);

    await expect(service.sendOrderToPrint('ORD-2026-000999', null)).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
  });
});
