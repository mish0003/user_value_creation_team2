import { randomUUID } from 'node:crypto';

// Builds a valid event envelope (contracts.md, section 2) for the tests
export function envelope(messageType: string, source: string, data: Record<string, unknown>, sentAt = '2026-11-28T10:00:00Z') {
  return {
    meta: { message_id: randomUUID(), message_type: messageType, source, sent_at: sentAt, version: 1 },
    data,
  };
}

export const address = {
  recipient_name: 'Fiona de Vries', street: 'Edisonweg', house_number: '4',
  postal_code: '4382 NW', city: 'Vlissingen', country: 'NL',
};

// One valid example per event type from contracts.md, section 6
export const examples: Record<string, { source: string; data: Record<string, unknown> }> = {
  order_created: { source: 'webshop', data: {
    order_number: 'ORD-2026-000123', customer_type: 'B2C',
    lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 2, unit_price_cents: 1295 }],
    delivery_address: address, required_delivery_date: '2026-12-04', promised_delivery_date: '2026-12-04',
  } },
  shipment_unknown: {source:'dhl',data:{order_number:'ORD-2026-000123',shipment_id:'SHP-000312',reason:'package_lost'}},
  stuck_in_customs: {source:'dhl',data:{order_number:'PO-2026-000045',shipment_id:'SHP-000301',leg:'hk_to_warehouse',reason:'stuck_in_customs'}},
  capacity_shortage: {source:'dhl',data:{capacity_date:'2026-12-05',affected_order_numbers:['ORD-2026-000123'],affected_shipment_ids:['SHP-000312']}},
  capacity_shortage_ended: {source:'dhl',data:{capacity_date:'2026-12-05',affected_order_numbers:['ORD-2026-000123'],affected_shipment_ids:['SHP-000312']}},
  rejected_demand: { source: 'webshop', data: { customer_type: 'B2B', lines: [{ sku: 'SKU02LW', requested: 5, available: 3 }] } },
  sent_to_print: { source: 'warehouse', data: { order_number: 'ORD-2026-000123' } },
  print_started: { source: 'printing', data: { order_number: 'ORD-2026-000123', print_job_id: 7 } },
  printed: { source: 'printing', data: { order_number: 'ORD-2026-000123', print_job_ids: [7] } },
  print_breakdown: { source: 'printing', data: { affected_order_numbers: ['ORD-2026-000123', 'ORD-2026-000124'], expected_repair_at: '2026-11-29T12:00:00Z' } },
  print_repaired: { source: 'printing', data: { affected_order_numbers: ['ORD-2026-000123'] } },
  picked_up: { source: 'dhl', data: { order_number: 'ORD-2026-000123', shipment_id: 'SHP-000312' } },
  in_transit: { source: 'dhl', data: { order_number: 'ORD-2026-000123', shipment_id: 'SHP-000312', eta: '2026-12-01T16:00:00Z' } },
  delivered: { source: 'dhl', data: { order_number: 'ORD-2026-000123', shipment_id: 'SHP-000312', delivered_at: '2026-12-01T15:30:00Z' } },
  delivery_failed: { source: 'dhl', data: { order_number: 'ORD-2026-000123', shipment_id: 'SHP-000312', reason: 'customer_not_home', next_attempt_date: '2026-12-02' } },
  po_dispatched: { source: 'hongkong', data: {
    po_number: 'PO-2026-000045', lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 200 }],
    dispatched_at: '2026-11-28T08:00:00Z', eta: '2026-12-20T00:00:00Z',
  } },
  // As proposed in the Sprint 1 report; reorder_quantity is optional
  low_stock: { source: 'warehouse', data: { sku: 'SKU03MP', available_quantity: 8, reorder_point: 15 } },
  low_stock_resolved: { source: 'warehouse', data: { sku: 'SKU03MP', available_quantity: 20, reorder_point: 15 } },
  goods_received: { source: 'warehouse', data: {
    po_number: 'PO-2026-000046', lines: [{ line_number: 1, sku: 'SKU03MP', quantity: 150 }],
    received_at: '2026-12-18T10:30:00Z',
  } },
  // US-CT-05: a shipment with SKU02LW (the SKU of the order example) held in customs, and its release
  customs_hold: { source: 'hongkong', data: {
    po_number: 'PO-2026-000044', asn_number: 'ASN-000044', lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 300 }],
    customs_location: 'Port of Rotterdam', expected_release_date: '2026-12-12', held_at: '2026-11-28T11:00:00Z',
  } },
  customs_released: { source: 'hongkong', data: {
    po_number: 'PO-2026-000044', asn_number: 'ASN-000044', lines: [{ line_number: 1, sku: 'SKU02LW', quantity: 300 }],
    released_at: '2026-11-29T09:00:00Z',
  } },
};

export function example(messageType: string, sentAt?: string) {
  const { source, data } = examples[messageType];
  return envelope(messageType, source, structuredClone(data), sentAt);
}
