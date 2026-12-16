#!/usr/bin/env node

/**
 * WAREHOUSE-SERVICE API SMOKE TEST
 *
 * Run the server first: npm run dev
 * Then run: npm run test:api
 *
 * Targets http://localhost:$PORT (default 3002), or BASE_URL if set.
 */

import 'dotenv/config';

const BASE = process.env.BASE_URL || `http://localhost:${process.env.PORT || 3002}`;

async function request(method, path, { body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

// New order numbers on every run (ORD-2026-9xxxxx), so the smoke test can be repeated without a new seed
const run = String(Date.now() % 100000).padStart(5, '0');
const ORDER_A = `ORD-2026-9${run}`;
const ORDER_B = `ORD-2026-8${run}`;
const ORDER_C = `ORD-2026-7${run}`;
const ORDER_D = `ORD-2026-6${run}`;
const ORDER_E = `ORD-2026-5${run}`;
const ORDER_F = `ORD-2026-4${run}`;
const ORDER_G = `ORD-2026-3${run}`;
let reservationRef;
let mugAvailableBefore; // available mugs before this run reserves anything (US-WH-05)
let mugBeforePick; // the mug's stock row just before 'Sent to print' (US-WH-10)
let animalOnHandBefore; // SKU01MW on hand before the stock correction, to put it back afterwards (US-WH-15)
let receivedPoNumber; // the purchase order received by the goods receipt test (US-WH-09)
let mugBeforeReturn; // the mug's stock row just before the sellable return (US-WH-11)
const PICK_QUANTITY = 2; // mugs sent to print for ORDER_C: 1 comes back sellable, 1 written off (US-WH-11)
let animalReorderBefore; // SKU01MW reorder point and quantity before the change, to put them back (US-WH-16)

// A POST /api/reservations body for one mug (contracts.md, section 5.1)
const reservationBody = (orderNumber, quantity) => ({
  meta: { message_type: 'create_reservation', source: 'smoke-test', version: 1 },
  data: { order_number: orderNumber, lines: [{ line_number: 1, sku: 'SKU02LW', quantity }] },
});

// A POST /api/reservations body with several lines, e.g. [['SKU02LW', 1], ['SKU01SB', 1]]
const multiLineBody = (orderNumber, lines) => ({
  meta: { message_type: 'create_reservation', source: 'smoke-test', version: 1 },
  data: {
    order_number: orderNumber,
    lines: lines.map(([sku, quantity], index) => ({ line_number: index + 1, sku, quantity })),
  },
});

// The mug's row in the stock overview right now (on hand, reserved, available)
const mugStock = async () => {
  const res = await request('GET', '/api/stock');
  return res.data.data.stock.find((row) => row.sku === 'SKU02LW');
};

// One SKU's row in the stock overview right now
const stockRowOf = async (sku) => {
  const res = await request('GET', '/api/stock');
  return res.data.data.stock.find((row) => row.sku === sku);
};

// A POST /api/stock/corrections body: the counted stock on hand of one SKU (US-WH-15)
const correctionBody = (sku, quantityOnHand) => ({
  meta: { message_type: 'stock_correction', source: 'smoke-test', version: 1 },
  data: { sku, quantity_on_hand: quantityOnHand, operator_id: 'Smoke test' },
});

// A PUT /api/stock/{sku}/reorder-settings body, as the control tower sends it (US-CT-04, US-WH-16)
const reorderBody = (reorderPoint, reorderQuantity, role) => ({
  meta: { message_type: 'reorder_settings', source: 'smoke-test', version: 1 },
  data: { reorder_point: reorderPoint, reorder_quantity: reorderQuantity, role },
});

// The purchase orders that are not received yet (US-WH-09)
const openPurchaseOrders = async () => {
  const res = await request('GET', '/api/purchase-orders?open=true');
  return res.data.data.purchase_orders;
};

// The open LOW_STOCK alerts of one SKU right now
const openLowStockAlerts = async (sku) => {
  const res = await request('GET', '/api/alerts?open=true');
  return res.data.data.alerts.filter((alert) => alert.sku === sku && alert.alert_type === 'LOW_STOCK');
};

// The low-stock check runs just after the answer, so give it a moment
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

// The available quantity of one SKU right now
const availableOf = async (sku) => {
  const res = await request('GET', `/api/stock/availability?sku=${sku}&quantity=1`);
  return res.data.data.available_quantity;
};

const tests = [
  { name: 'Health check', expect: 200, fn: () => request('GET', '/health') },
  {
    name: 'List products', expect: 200,
    fn: () => request('GET', '/api/products'),
    check: (res) => Array.isArray(res.data?.data?.products) && res.data.meta?.source === 'warehouse',
  },
  {
    name: 'Products have the contract fields', expect: 200,
    fn: () => request('GET', '/api/products'),
    check: (res) => res.data.data.products.every((p) =>
      typeof p.sku === 'string' && typeof p.name === 'string'
      && Number.isInteger(p.unit_price_cents) && Number.isInteger(p.available_quantity) && p.available_quantity >= 0),
  },
  {
    name: 'Mug SKU02LW is in the list', expect: 200,
    fn: () => request('GET', '/api/products'),
    check: (res) => res.data.data.products.some((p) => p.sku === 'SKU02LW'),
  },
  {
    name: 'Stock list with on hand, reserved and re-order flag', expect: 200,
    fn: () => request('GET', '/api/stock'),
    check: (res) => res.data.data.stock.every((row) =>
      row.available_quantity === Math.max(row.quantity_on_hand - row.quantity_reserved, 0)
      && typeof row.below_reorder_point === 'boolean'),
  },
  {
    // US-WH-03: total owned = Middelburg + in transit + Hong Kong; available is separate and excludes reserved
    name: 'Total owned is the three locations added up', expect: 200,
    fn: () => request('GET', '/api/stock'),
    check: (res) => res.data.data.stock.every((row) =>
      row.quantity_owned === row.quantity_on_hand + row.quantity_in_transit + row.quantity_hong_kong
      && row.available_quantity === Math.max(row.quantity_on_hand - row.quantity_reserved, 0)),
  },
  {
    // US-WH-02 / WH-01: every SKU is SKU + 2-digit product number + size letter + colour letter, e.g. SKU02LW
    name: 'Every SKU follows the SKU format', expect: 200,
    fn: () => request('GET', '/api/stock'),
    check: (res) => res.data.data.stock.length > 0
      && res.data.data.stock.every((row) => /^SKU\d{2}[A-Z][A-Z]$/.test(row.sku)),
  },
  {
    name: 'Availability check with a badly formatted SKU', expect: 400,
    fn: () => request('GET', '/api/stock/availability?sku=sku2lw&quantity=1'),
    check: (res) => res.data.error.code === 'VALIDATION_ERROR',
  },
  {
    // US-WH-12: the web shop gets exactly the SKUs that are on the client's fixed product list
    name: 'Products are exactly the SKUs on the product list', expect: 200,
    fn: async () => {
      const stock = await request('GET', '/api/stock');
      const products = await request('GET', '/api/products');
      const listed = stock.data.data.stock.filter((row) => row.on_product_list).map((row) => row.sku).sort();
      const shown = products.data.data.products.map((product) => product.sku).sort();
      return { status: products.status, data: { listed, shown } };
    },
    check: (res) => JSON.stringify(res.data.listed) === JSON.stringify(res.data.shown),
  },
  {
    name: 'Availability check for 1 mug', expect: 200,
    fn: () => request('GET', '/api/stock/availability?sku=SKU02LW&quantity=1'),
    check: (res) => {
      mugAvailableBefore = res.data.data.available_quantity;
      return res.data.data.sku === 'SKU02LW' && res.data.data.requested === 1;
    },
  },
  {
    name: 'Availability check for an unknown SKU', expect: 404,
    fn: () => request('GET', '/api/stock/availability?sku=SKU99XX&quantity=1'),
  },
  {
    name: 'Reserve stock for a new order', expect: 201,
    fn: () => request('POST', '/api/reservations', { body: reservationBody(ORDER_A, 1) }),
    check: (res) => {
      reservationRef = res.data.data.reservations[0]?.reservation_ref;
      return /^RES-\d{6}$/.test(reservationRef ?? '');
    },
  },
  {
    // US-WH-05: reserved stock is no longer counted as available
    name: 'Reserved stock is no longer available', expect: 200,
    fn: () => request('GET', '/api/stock/availability?sku=SKU02LW&quantity=1'),
    check: (res) => res.data.data.available_quantity === mugAvailableBefore - 1,
  },
  {
    name: 'Reservation status of that order', expect: 200,
    fn: () => request('GET', `/api/reservations?order_number=${ORDER_A}`),
    check: (res) => res.data.data.reservations[0]?.status === 'reserved',
  },
  {
    name: 'Reserving the same order again', expect: 409,
    fn: () => request('POST', '/api/reservations', { body: reservationBody(ORDER_A, 1) }),
    check: (res) => res.data.error.code === 'DUPLICATE',
  },
  {
    name: 'Order for more than the stock is rejected', expect: 409,
    fn: () => request('POST', '/api/reservations', { body: reservationBody(ORDER_B, 100000) }),
    check: (res) => res.data.error.code === 'INSUFFICIENT_STOCK' && res.data.error.details[0]?.sku === 'SKU02LW',
  },
  {
    name: 'Release the reservation', expect: 204,
    fn: () => request('DELETE', `/api/reservations/${reservationRef}`),
  },
  {
    name: 'Released stock is available again', expect: 200,
    fn: () => request('GET', '/api/stock/availability?sku=SKU02LW&quantity=1'),
    check: (res) => res.data.data.available_quantity === mugAvailableBefore,
  },
  {
    // US-WH-05: all lines are reserved together, each with its own reservation reference
    name: 'Two-line order gets a reservation reference per line', expect: 201,
    fn: () => request('POST', '/api/reservations', { body: multiLineBody(ORDER_D, [['SKU02LW', 1], ['SKU01SB', 1]]) }),
    check: (res) => {
      const refs = res.data.data.reservations.map((line) => line.reservation_ref);
      return refs.length === 2 && new Set(refs).size === 2 && refs.every((ref) => /^RES-\d{6}$/.test(ref));
    },
  },
  {
    // Give the two lines back, so repeated runs do not use up the demo stock
    name: 'Release both lines of the two-line order', expect: 204,
    fn: async () => {
      const status = await request('GET', `/api/reservations?order_number=${ORDER_D}`);
      const results = [];
      for (const line of status.data.data.reservations) {
        results.push(await request('DELETE', `/api/reservations/${line.reservation_ref}`));
      }
      return { status: results.every((result) => result.status === 204) ? 204 : 500, data: results };
    },
  },
  {
    // US-WH-05: one short line rejects the whole order, so the line that would fit is not reserved either
    name: 'One short line reserves none of the lines', expect: 409,
    fn: async () => {
      const before = await availableOf('SKU01SB');
      const res = await request('POST', '/api/reservations', { body: multiLineBody(ORDER_E, [['SKU01SB', 1], ['SKU02LW', 100000]]) });
      const after = await availableOf('SKU01SB');
      return { status: res.status, data: { code: res.data.error?.code, before, after } };
    },
    check: (res) => res.data.code === 'INSUFFICIENT_STOCK' && res.data.after === res.data.before,
  },
  {
    // US-WH-07: an order that takes the stuffed animal (reorder point 10) from 10 or more to 9 opens one alert
    name: 'Dropping below the reorder point opens one low-stock alert', expect: 201,
    fn: async () => {
      const available = await availableOf('SKU01SB');
      if (available < 11) return { status: 0, data: 'Reseed first: SKU01SB needs at least 11 available' };
      const res = await request('POST', '/api/reservations', { body: multiLineBody(ORDER_F, [['SKU01SB', available - 9]]) });
      await settle();
      return { status: res.status, data: { alerts: await openLowStockAlerts('SKU01SB') } };
    },
    check: (res) => res.data.alerts.length === 1
      && res.data.alerts[0].message === 'Available stock of SKU01SB (9) is below its reorder point (10)',
  },
  {
    // US-WH-07: "sent once per drop below the reorder point, not after every order"
    name: 'Another order while below opens no second alert', expect: 201,
    fn: async () => {
      const res = await request('POST', '/api/reservations', { body: multiLineBody(ORDER_G, [['SKU01SB', 1]]) });
      await settle();
      return { status: res.status, data: { alerts: await openLowStockAlerts('SKU01SB') } };
    },
    check: (res) => res.data.alerts.length === 1,
  },
  {
    // Releasing both orders brings the stock back above the reorder point, so the alert is resolved
    name: 'Back above the reorder point resolves the alert', expect: 204,
    fn: async () => {
      for (const order of [ORDER_F, ORDER_G]) {
        const status = await request('GET', `/api/reservations?order_number=${order}`);
        for (const line of status.data.data.reservations) await request('DELETE', `/api/reservations/${line.reservation_ref}`);
      }
      await settle();
      return { status: 204, data: { alerts: await openLowStockAlerts('SKU01SB') } };
    },
    check: (res) => res.data.alerts.length === 0,
  },
  {
    // US-WH-15: the stuffed animal (reorder point 10) is corrected to 5, which is below the reorder point
    name: 'Stock correction shows the new quantity at once and sends the low-stock message', expect: 200,
    fn: async () => {
      const before = await stockRowOf('SKU01MW');
      animalOnHandBefore = before.quantity_on_hand;
      if (before.quantity_reserved > 5 || before.available_quantity < 10) {
        return { status: 0, data: 'Reseed first: SKU01MW needs at least 10 available and at most 5 reserved' };
      }
      const res = await request('POST', '/api/stock/corrections', { body: correctionBody('SKU01MW', 5) });
      const after = await stockRowOf('SKU01MW');
      return { status: res.status, data: { answer: res.data.data, after, alerts: await openLowStockAlerts('SKU01MW') } };
    },
    check: (res) => res.data.answer.stock.quantity_on_hand === 5
      && res.data.after.quantity_on_hand === 5
      && res.data.after.below_reorder_point === true
      && res.data.after.low_stock_alert_open === true
      && res.data.alerts.length === 1,
  },
  {
    // A second correction while still below updates the alert (and sends the new numbers to the control tower)
    name: 'A second correction while below updates the alert, no second alert', expect: 200,
    fn: async () => {
      const res = await request('POST', '/api/stock/corrections', { body: correctionBody('SKU01MW', 3) });
      return { status: res.status, data: { answer: res.data.data, alerts: await openLowStockAlerts('SKU01MW') } };
    },
    check: (res) => res.data.alerts.length === 1
      && res.data.alerts[0].message === 'Available stock of SKU01MW (3) is below its reorder point (10)',
  },
  {
    // US-WH-15: a correction below the stock reserved for orders is refused and changes nothing
    name: 'Stock correction below the reserved stock is refused', expect: 409,
    fn: async () => {
      const before = await mugStock();
      if (before.quantity_reserved === 0) return { status: 0, data: 'Reseed first: SKU02LW needs reserved stock' };
      const res = await request('POST', '/api/stock/corrections', { body: correctionBody('SKU02LW', before.quantity_reserved - 1) });
      const after = await mugStock();
      return { status: res.status, data: { code: res.data.error?.code, before: before.quantity_on_hand, after: after.quantity_on_hand } };
    },
    check: (res) => res.data.code === 'INSUFFICIENT_STOCK' && res.data.after === res.data.before,
  },
  {
    name: 'Stock correction with a negative quantity', expect: 400,
    fn: () => request('POST', '/api/stock/corrections', { body: correctionBody('SKU01MW', -1) }),
    check: (res) => res.data.error.code === 'VALIDATION_ERROR',
  },
  {
    // Putting the stock back above the reorder point resolves the alert, so repeated runs start the same way
    name: 'Correcting back up resolves the alert', expect: 200,
    fn: async () => {
      const res = await request('POST', '/api/stock/corrections', { body: correctionBody('SKU01MW', animalOnHandBefore) });
      return { status: res.status, data: { answer: res.data.data, alerts: await openLowStockAlerts('SKU01MW') } };
    },
    check: (res) => res.data.answer.stock.quantity_on_hand === animalOnHandBefore
      && res.data.answer.low_stock_message_sent === false
      && res.data.alerts.length === 0,
  },
  {
    // US-CT-04: only the supervisor role may change the reorder settings
    name: 'Reorder settings change by an operator is refused', expect: 403,
    fn: () => request('PUT', '/api/stock/SKU01MW/reorder-settings', { body: reorderBody(20, 100, 'operator') }),
    check: (res) => res.data.error.code === 'FORBIDDEN',
  },
  {
    // US-WH-16: a supervisor raises the reorder point above the available stock; the low-stock check uses it at once
    name: 'New reorder point is saved and used by the low-stock check', expect: 200,
    fn: async () => {
      const before = await stockRowOf('SKU01MW');
      animalReorderBefore = { point: before.reorder_point, quantity: before.reorder_quantity };
      const res = await request('PUT', '/api/stock/SKU01MW/reorder-settings', {
        body: reorderBody(before.available_quantity + 1, before.reorder_quantity + 10, 'supervisor'),
      });
      const after = await stockRowOf('SKU01MW');
      return { status: res.status, data: { before, after, alerts: await openLowStockAlerts('SKU01MW') } };
    },
    check: (res) => res.data.after.reorder_point === res.data.before.available_quantity + 1
      && res.data.after.reorder_quantity === res.data.before.reorder_quantity + 10
      && res.data.after.below_reorder_point === true
      && res.data.after.low_stock_alert_open === true
      && res.data.alerts.length === 1,
  },
  {
    // Putting the old values back resolves the alert, so repeated runs start the same way
    name: 'Old reorder settings back resolves the alert', expect: 200,
    fn: async () => {
      const res = await request('PUT', '/api/stock/SKU01MW/reorder-settings', {
        body: reorderBody(animalReorderBefore.point, animalReorderBefore.quantity, 'supervisor'),
      });
      return { status: res.status, data: { answer: res.data.data, alerts: await openLowStockAlerts('SKU01MW') } };
    },
    check: (res) => res.data.answer.stock.reorder_point === animalReorderBefore.point && res.data.alerts.length === 0,
  },
  {
    name: 'Open purchase orders to Hong Kong', expect: 200,
    fn: () => request('GET', '/api/purchase-orders?open=true'),
    check: (res) => res.data.data.purchase_orders.every((po) =>
      /^PO-\d{4}-\d{6}$/.test(po.po_number) && po.status !== 'RECEIVED' && po.lines.length > 0
      && po.lines.every((line) => line.received_quantity === null)),
  },
  {
    // US-WH-09: receive everything that was ordered; Middelburg and available go up, total owned stays the same
    // (the stock only moves from in transit / Hong Kong to Middelburg)
    name: 'Goods receipt raises the stock in Middelburg and the available stock', expect: 200,
    fn: async () => {
      const open = await openPurchaseOrders();
      if (open.length === 0) return { status: 0, data: 'Reseed first: every purchase order is already received' };
      const po = open.find((p) => p.po_number === 'PO-2026-000046') ?? open[0];
      receivedPoNumber = po.po_number;
      const before = await Promise.all(po.lines.map((line) => stockRowOf(line.sku)));
      const res = await request('POST', `/api/purchase-orders/${po.po_number}/receipt`, {
        body: {
          meta: { message_type: 'goods_receipt', source: 'smoke-test', version: 1 },
          data: {
            lines: po.lines.map((line) => ({ line_number: line.line_number, sku: line.sku, quantity: line.requested_quantity })),
            operator_id: 'Smoke test',
          },
        },
      });
      const after = await Promise.all(po.lines.map((line) => stockRowOf(line.sku)));
      return { status: res.status, data: { po, before, after, answer: res.data.data ?? res.data } };
    },
    check: (res) => res.data.po.lines.every((line, i) => {
      const { before, after } = { before: res.data.before[i], after: res.data.after[i] };
      return after.quantity_on_hand === before.quantity_on_hand + line.requested_quantity
        && after.available_quantity === before.available_quantity + line.requested_quantity
        && after.quantity_owned === before.quantity_owned;
    }) && typeof res.data.answer.control_tower_notified === 'boolean' && res.data.answer.quantity_mismatches === 0,
  },
  {
    name: 'A received purchase order is no longer open', expect: 200,
    fn: () => request('GET', '/api/purchase-orders'),
    check: (res) => res.data.data.purchase_orders.some((po) => po.po_number === receivedPoNumber && po.status === 'RECEIVED'
      && po.lines.every((line) => line.received_quantity === line.requested_quantity)),
  },
  {
    name: 'Receiving the same purchase order twice', expect: 409,
    fn: () => request('POST', `/api/purchase-orders/${receivedPoNumber}/receipt`, {
      body: { data: { lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 1 }] } },
    }),
    check: (res) => res.data.error.code === 'DUPLICATE',
  },
  {
    // DHL calls this when it delivered a Hong Kong shipment at the warehouse; it stays in the goods receipt list
    name: 'DHL marks an open purchase order as arrived', expect: 200,
    fn: async () => {
      const open = await openPurchaseOrders();
      if (open.length === 0) return { status: 0, data: 'Reseed first: every purchase order is already received' };
      const res = await request('POST', `/api/purchase-orders/${open[0].po_number}/arrived`, {
        body: { meta: { message_type: 'shipment_delivered', source: 'smoke-test', version: 1 }, data: { shipment_id: 'SHP-SMOKE' } },
      });
      const after = await openPurchaseOrders();
      return { status: res.status, data: { po: open[0].po_number, answer: res.data.data, after } };
    },
    check: (res) => res.data.answer.purchase_order.status === 'ARRIVED'
      && res.data.after.some((po) => po.po_number === res.data.po && po.status === 'ARRIVED'),
  },
  {
    name: 'Goods receipt for an unknown purchase order', expect: 404,
    fn: () => request('POST', '/api/purchase-orders/PO-2026-999999/receipt', {
      body: { data: { lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 1 }] } },
    }),
    check: (res) => res.data.error.code === 'NOT_FOUND',
  },
  {
    name: 'Reserve stock for an order to send to print', expect: 201,
    fn: () => request('POST', '/api/reservations', { body: reservationBody(ORDER_C, PICK_QUANTITY) }),
  },
  {
    // 200 also when DHL or the control tower is not running; "warning" then says who was not told
    name: 'Sent to print', expect: 200,
    fn: async () => {
      mugBeforePick = await mugStock();
      return request('POST', `/api/orders/${ORDER_C}/sent-to-print`, { body: { data: { operator_id: 'Smoke test' } } });
    },
    check: (res) => res.data.data.reservations.every((line) => line.status === 'picked')
      && typeof res.data.data.dhl_booked === 'boolean'
      && typeof res.data.data.control_tower_notified === 'boolean',
  },
  {
    // US-WH-10: the picked blanks leave the warehouse, so on hand and reserved both go down by the picked quantity
    name: 'Picked stock is deducted from on hand and reserved', expect: 200,
    fn: async () => {
      const after = await mugStock();
      return { status: 200, data: { before: mugBeforePick, after } };
    },
    check: (res) => res.data.after.quantity_on_hand === res.data.before.quantity_on_hand - PICK_QUANTITY
      && res.data.after.quantity_reserved === res.data.before.quantity_reserved - PICK_QUANTITY
      && res.data.after.available_quantity === res.data.before.available_quantity,
  },
  {
    name: 'Sent to print twice', expect: 409,
    fn: () => request('POST', `/api/orders/${ORDER_C}/sent-to-print`),
    check: (res) => res.data.error.code === 'DUPLICATE',
  },
  {
    // US-WH-11: the shipped (picked) line can come back
    name: 'Shipped order lines can be returned', expect: 200,
    fn: () => request('GET', `/api/orders/${ORDER_C}/returns`),
    check: (res) => res.data.data.lines.length === 1
      && res.data.data.lines[0].quantity_shipped === PICK_QUANTITY
      && res.data.data.lines[0].returnable_quantity === PICK_QUANTITY,
  },
  {
    // US-WH-11: "Sellable products are added back to the available stock"
    name: 'A sellable return goes back into the available stock', expect: 200,
    fn: async () => {
      mugBeforeReturn = await mugStock();
      const res = await request('POST', `/api/orders/${ORDER_C}/returns`, {
        body: { data: { lines: [{ line_number: 1, quantity: 1, condition: 'SELLABLE' }], operator_id: 'Smoke test' } },
      });
      return { status: res.status, data: { before: mugBeforeReturn, after: await mugStock() } };
    },
    check: (res) => res.data.after.quantity_on_hand === res.data.before.quantity_on_hand + 1
      && res.data.after.available_quantity === res.data.before.available_quantity + 1,
  },
  {
    // A written-off product is recorded, but the stock does not change
    name: 'A written-off return leaves the stock unchanged', expect: 200,
    fn: async () => {
      const before = await mugStock();
      const res = await request('POST', `/api/orders/${ORDER_C}/returns`, {
        body: { data: { lines: [{ line_number: 1, quantity: 1, condition: 'WRITTEN_OFF' }] } },
      });
      return { status: res.status, data: { before, after: await mugStock(), lines: res.data.data?.lines } };
    },
    check: (res) => res.data.after.quantity_on_hand === res.data.before.quantity_on_hand
      && res.data.lines[0].quantity_returned === PICK_QUANTITY && res.data.lines[0].returnable_quantity === 0,
  },
  {
    name: 'Nothing more comes back than was shipped', expect: 400,
    fn: () => request('POST', `/api/orders/${ORDER_C}/returns`, {
      body: { data: { lines: [{ line_number: 1, quantity: 1, condition: 'SELLABLE' }] } },
    }),
    check: (res) => res.data.error.code === 'VALIDATION_ERROR',
  },
  {
    // A reserved line never left the warehouse, so it cannot come back
    name: 'A line that was never shipped cannot be returned', expect: 409,
    fn: () => request('POST', '/api/orders/ORD-2026-000101/returns', {
      body: { data: { lines: [{ line_number: 1, quantity: 1, condition: 'SELLABLE' }] } },
    }),
    check: (res) => res.data.error.code === 'INVALID_STATUS',
  },
];

async function runTests() {
  console.log('\nWAREHOUSE-SERVICE API SMOKE TEST\n');
  console.log(`Target: ${BASE}\n`);

  let failed = 0;
  for (const test of tests) {
    try {
      const result = await test.fn();
      const ok = result.status === test.expect && (test.check?.(result) ?? true);
      if (!ok) failed++;
      console.log(`${ok ? 'OK  ' : 'FAIL'} ${test.name} (got ${result.status}, expected ${test.expect})`);
      if (!ok) console.log(`     ${JSON.stringify(result.data)}`);
    } catch (error) {
      console.log(`\nConnection error: ${error.cause?.code || error.message}`);
      console.log(`Make sure the server is running at ${BASE} (npm run dev)\n`);
      process.exit(1);
    }
  }

  console.log(`\n${tests.length - failed}/${tests.length} passed\n`);
  process.exit(failed ? 1 : 0);
}

runTests();
