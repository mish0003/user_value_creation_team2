import { describe, expect, it, vi } from 'vitest';
import { loadReorderSettings, reorderSettingsError, saveReorderSettings, savedMessage } from './reorderSettings';

// A row of the warehouse stock list, with only the fields that matter here
const stockRow = (sku: string, onProductList = true) => ({
  sku, name: 'T-shirt', size: 'M', colour: 'Pink', unit_price_cents: 1795, quantity_on_hand: 8, quantity_reserved: 0,
  available_quantity: 8, reorder_point: 15, reorder_quantity: 50, below_reorder_point: true, on_product_list: onProductList,
});

const answer = (status: number, body: unknown) => vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));

describe('reorder settings (US-CT-04)', () => {
  it('loads the reorder settings of the SKUs on the product list', async () => {
    const requester = vi.fn().mockResolvedValue({ data: { stock: [stockRow('SKU03MP'), stockRow('SKU09XX', false)] } });

    const result = await loadReorderSettings(requester);

    expect(requester.mock.calls[0][0]).toBe('/warehouse/api/stock');
    expect(result).toEqual({
      unavailable: false,
      rows: [{
        sku: 'SKU03MP', name: 'T-shirt', size: 'M', colour: 'Pink', available_quantity: 8,
        reorder_point: 15, reorder_quantity: 50, below_reorder_point: true,
      }],
    });
  });

  it('is unavailable when the warehouse cannot be reached', async () => {
    const result = await loadReorderSettings(vi.fn().mockRejectedValue(new Error('503 Service Unavailable')));

    expect(result).toEqual({ rows: [], unavailable: true });
  });

  it('accepts a reorder point of 0 or more and a reorder quantity of 1 or more', () => {
    expect(reorderSettingsError(0, 1)).toBeNull();
    expect(reorderSettingsError(20, 80)).toBeNull();
  });

  it('refuses an empty, negative or broken reorder point', () => {
    expect(reorderSettingsError(null, 80)).toBe('The reorder point must be a whole number of 0 or more.');
    expect(reorderSettingsError(-1, 80)).toBe('The reorder point must be a whole number of 0 or more.');
    expect(reorderSettingsError(2.5, 80)).toBe('The reorder point must be a whole number of 0 or more.');
  });

  it('refuses a reorder quantity below 1', () => {
    expect(reorderSettingsError(20, 0)).toBe('The reorder quantity must be a whole number of 1 or more.');
    expect(reorderSettingsError(20, null)).toBe('The reorder quantity must be a whole number of 1 or more.');
  });

  it('sends the new values with the role to the warehouse through the gateway', async () => {
    const fetcher = answer(200, {
      data: { stock: { ...stockRow('SKU03MP'), reorder_point: 20, reorder_quantity: 80 }, low_stock_message_sent: false, warning: null },
    });

    const outcome = await saveReorderSettings('SKU03MP', 20, 80, 'supervisor', fetcher);

    expect(fetcher.mock.calls[0][0]).toMatch(/\/warehouse\/api\/stock\/SKU03MP\/reorder-settings$/);
    expect(fetcher.mock.calls[0][1].method).toBe('PUT');
    expect(JSON.parse(fetcher.mock.calls[0][1].body).data).toEqual({ reorder_point: 20, reorder_quantity: 80, role: 'supervisor' });
    expect(outcome).toMatchObject({
      kind: 'success',
      message: 'SKU03MP: reorder point 20, reorder quantity 80. The warehouse uses the new values.',
    });
    expect(outcome.row?.reorder_point).toBe(20);
  });

  it('says when the new reorder point made the warehouse send a low-stock alert', () => {
    const row = { ...stockRow('SKU03MP'), reorder_point: 20, reorder_quantity: 80 };

    expect(savedMessage(row, true)).toContain('8 available is below the new reorder point, so the warehouse sent a low-stock alert.');
  });

  it('says the low-stock alert is closed when the new reorder point is no longer above the stock', () => {
    const row = { ...stockRow('SKU03MP'), reorder_point: 5, below_reorder_point: false };

    expect(savedMessage(row, false, true)).toContain('8 available is no longer below the reorder point, so its low-stock alert is closed.');
  });

  it('shows a warning when the values were saved but the control tower was not told', async () => {
    const fetcher = answer(200, {
      data: { stock: stockRow('SKU03MP'), low_stock_message_sent: false, warning: 'Reorder settings saved, but the low-stock check failed' },
    });

    const outcome = await saveReorderSettings('SKU03MP', 15, 50, 'supervisor', fetcher);

    expect(outcome.kind).toBe('warning');
  });

  it('shows the warehouse error when an operator tries to change the values', async () => {
    const fetcher = answer(403, { error: { code: 'FORBIDDEN', message: 'Only a supervisor can change the reorder point and reorder quantity' } });

    const outcome = await saveReorderSettings('SKU03MP', 20, 80, 'operator', fetcher);

    expect(outcome).toEqual({ kind: 'error', message: 'Only a supervisor can change the reorder point and reorder quantity', row: null });
  });

  it('says nothing was changed when the warehouse cannot be reached', async () => {
    const outcome = await saveReorderSettings('SKU03MP', 20, 80, 'supervisor', vi.fn().mockRejectedValue(new Error('fetch failed')));

    expect(outcome).toEqual({ kind: 'error', message: 'The warehouse could not be reached. Nothing was changed.', row: null });
  });
});
