import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the real service with a fake one, so the test does not need the SQLite database.
// vi.hoisted makes the fake function exist before vi.mock runs.
const { getProducts } = vi.hoisted(() => ({ getProducts: vi.fn() }));
vi.mock('../src/services/index.js', () => ({ inventoryService: { getProducts }, reservationService: {}, stockAlertService: {}, stockCorrectionService: {}, purchaseOrderService: {}, reorderSettingsService: {}, returnService: {} }));

import { app } from '../src/app.js';

// One fake product, shaped like a row from the database
const fakeProduct = {
  id: 3,
  sku: 'SKU02LW',
  productName: 'Mug',
  size: 'L',
  colour: 'White',
  unitPriceCents: 1295,
  onProductList: true,
  quantityOnHand: 40,
  quantityReserved: 8,
  quantityInTransit: 0,
  quantityHongKong: 200,
  reorderPoint: 20,
  reorderQuantity: 200,
  updatedAt: new Date('2026-11-29T10:00:00Z'),
};

let server: Server;
let baseUrl: string;

// Start the app on a free port (0 = let the computer choose), so the test never clashes with port 3002
beforeAll(() => {
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  getProducts.mockReset();
});

describe('GET /api/products', () => {
  it('returns the products in the meta/data format from contracts.md', async () => {
    getProducts.mockResolvedValue([fakeProduct]);

    const response = await fetch(`${baseUrl}/api/products`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.source).toBe('warehouse');
    expect(body.meta.message_type).toBe('product_list');
    expect(body.meta.version).toBe(1);
    expect(body.data.products).toEqual([
      {
        sku: 'SKU02LW',
        name: 'Mug',
        size: 'L',
        colour: 'White',
        unit_price_cents: 1295,
        available_quantity: 32,
      },
    ]);
  });

  it('does not count stock in transit or in Hong Kong as available', async () => {
    getProducts.mockResolvedValue([{ ...fakeProduct, quantityOnHand: 0, quantityReserved: 0, quantityInTransit: 50 }]);

    const response = await fetch(`${baseUrl}/api/products`);
    const body = await response.json();

    expect(body.data.products[0].available_quantity).toBe(0);
  });

  // US-WH-12: only SKUs from the client's fixed product list are returned
  it('leaves out SKUs that are not on the product list', async () => {
    getProducts.mockResolvedValue([fakeProduct, { ...fakeProduct, sku: 'SKU09XX', onProductList: false }]);

    const response = await fetch(`${baseUrl}/api/products`);
    const body = await response.json();

    expect(body.data.products.map((product: { sku: string }) => product.sku)).toEqual(['SKU02LW']);
  });

  it('returns an empty list when the warehouse has no products', async () => {
    getProducts.mockResolvedValue([]);

    const response = await fetch(`${baseUrl}/api/products`);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.products).toEqual([]);
  });

  it('returns 500 INTERNAL_ERROR in the contract format when the database fails', async () => {
    getProducts.mockRejectedValue(new Error('database is locked'));
    // The error handler logs the error; keep the test output clean
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await fetch(`${baseUrl}/api/products`);
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.meta.message_type).toBe('error');
    expect(body.error.code).toBe('INTERNAL_ERROR');
    consoleError.mockRestore();
  });
});
