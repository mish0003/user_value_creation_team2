import { z } from 'zod';

// Formats from contracts.md, section 1
const orderNumber = z.string().regex(/^ORD-\d{4}-\d{6}$/, 'must look like ORD-2026-000123');
const poNumber = z.string().regex(/^PO-\d{4}-\d{6}$/, 'must look like PO-2026-000045');
const shipmentReference = z.union([orderNumber, poNumber]);
const shipmentLeg = z.enum(['hk_to_warehouse', 'warehouse_to_printing', 'print_to_customer']);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date like 2026-11-30');
const timestamp = z.string().datetime({ offset: true, message: 'must be an ISO 8601 timestamp like 2026-11-27T14:05:00Z' });
const positiveInt = z.number().int().positive();
// Printing uses numeric print job ids; a text id is accepted too, because the contract does not fix the type
const printJobId = z.union([z.number().int(), z.string().min(1)]);
const shipmentId = z.string().min(1);

const address = z.object({
  recipient_name: z.string().min(1),
  street: z.string().min(1),
  house_number: z.string().min(1),
  postal_code: z.string().min(1),
  city: z.string().min(1),
  country: z.string().min(1),
});

// The "data" section of every event type from contracts.md, section 6.
// passthrough(): extra fields are kept, so a partner can add information without breaking the control tower.
export const EVENT_DATA_SCHEMAS = {
  order_created: z.object({
    order_number: orderNumber,
    customer_type: z.enum(['B2C', 'B2B']),
    lines: z.array(z.object({
      line_number: positiveInt,
      sku: z.string().min(1),
      quantity: positiveInt,
      unit_price_cents: z.number().int().nonnegative(),
    }).passthrough()).min(1),
    delivery_address: address.passthrough(),
    required_delivery_date: date,
    promised_delivery_date: date,
  }).passthrough(),
  rejected_demand: z.object({
    customer_type: z.enum(['B2C', 'B2B']),
    lines: z.array(z.object({
      sku: z.string().min(1),
      requested: positiveInt,
      available: z.number().int().nonnegative(),
    }).passthrough()).min(1),
  }).passthrough(),
  sent_to_print: z.object({ order_number: orderNumber }).passthrough(),
  print_started: z.object({ order_number: orderNumber, print_job_id: printJobId }).passthrough(),
  printed: z.object({ order_number: orderNumber, print_job_ids: z.array(printJobId).min(1) }).passthrough(),
  print_breakdown: z.object({
    affected_order_numbers: z.array(orderNumber).min(1),
    expected_repair_at: timestamp,
  }).passthrough(),
  print_repaired: z.object({ affected_order_numbers: z.array(orderNumber).min(1) }).passthrough(),
  picked_up: z.object({ order_number: shipmentReference, shipment_id: shipmentId, leg: shipmentLeg.optional() }).passthrough(),
  in_transit: z.object({ order_number: shipmentReference, shipment_id: shipmentId, eta: timestamp, leg: shipmentLeg.optional() }).passthrough(),
  delivered: z.object({ order_number: shipmentReference, shipment_id: shipmentId, delivered_at: timestamp, leg: shipmentLeg.optional() }).passthrough(),
  delivery_failed: z.object({
    order_number: shipmentReference,
    shipment_id: shipmentId,
    leg: shipmentLeg.optional(),
    reason: z.enum(['incorrect_address', 'customer_not_home']),
    next_attempt_date: date,
  }).passthrough(),
  po_dispatched: z.object({
    po_number: poNumber,
    lines: z.array(z.object({
      line_number: positiveInt,
      sku: z.string().min(1),
      quantity: positiveInt,
    }).passthrough()).min(1),
    dispatched_at: timestamp,
    eta: timestamp,
  }).passthrough(),
  // Same payloads sent by DHL PR #238.
  shipment_unknown: z.object({order_number:orderNumber,shipment_id:shipmentId,reason:z.literal('package_lost')}).passthrough(),
  stuck_in_customs: z.object({order_number:shipmentReference,shipment_id:shipmentId,leg:shipmentLeg.optional(),reason:z.string().min(1).optional()}).passthrough(),
  capacity_shortage: z.object({capacity_date:date,affected_order_numbers:z.array(orderNumber).min(1),affected_shipment_ids:z.array(shipmentId).optional(),reason:z.string().optional()}).passthrough(),
  capacity_shortage_ended: z.object({capacity_date:date,affected_order_numbers:z.array(orderNumber).min(1),affected_shipment_ids:z.array(shipmentId).optional()}).passthrough(),
  // US-CT-03: the warehouse reports a SKU whose available stock dropped below its reorder point (WH-05).
  // Opens a low-stock alert with a reorder task for that SKU. Fields as proposed in the Sprint 1 report;
  // reorder_quantity is optional, so the reorder task can name the quantity when the warehouse sends it.
  low_stock: z.object({
    sku: z.string().min(1),
    available_quantity: z.number().int().nonnegative(),
    reorder_point: z.number().int().nonnegative(),
    reorder_quantity: positiveInt.optional(),
  }).passthrough(),
  // The warehouse's SKU is back at or above its reorder point without a goods receipt
  // (a stock correction, a release or a lower reorder point). Closes its low-stock alert.
  low_stock_resolved: z.object({
    sku: z.string().min(1),
    available_quantity: z.number().int().nonnegative(),
    reorder_point: z.number().int().nonnegative(),
  }).passthrough(),
  // US-CT-03: the warehouse registered the goods from a Hong Kong purchase order (WH-08).
  // Closes the low-stock alert of every SKU on the receipt.
  goods_received: z.object({
    po_number: poNumber,
    lines: z.array(z.object({
      line_number: positiveInt,
      sku: z.string().min(1),
      quantity: positiveInt,
    }).passthrough()).min(1),
    received_at: timestamp,
  }).passthrough(),
  // US-CT-05: Hong Kong reports that customs holds one of its shipments (US-HK-09, HK-04).
  // Hong Kong does not know our customer orders, so the event names the shipment and its SKUs;
  // the control tower works out the affected orders itself (lib/customs.ts).
  customs_hold: z.object({
    po_number: poNumber,
    asn_number: z.string().min(1),
    lines: z.array(z.object({
      line_number: positiveInt,
      sku: z.string().min(1),
      quantity: positiveInt,
    }).passthrough()).min(1),
    customs_location: z.string().min(1),
    expected_release_date: date,
    held_at: timestamp,
  }).passthrough(),
  // US-CT-05: customs released the shipment again (US-HK-10). Closes in_customs on the orders the hold marked.
  customs_released: z.object({
    po_number: poNumber,
    asn_number: z.string().min(1),
    lines: z.array(z.object({
      line_number: positiveInt,
      sku: z.string().min(1),
      quantity: positiveInt,
    }).passthrough()).min(1),
    released_at: timestamp,
  }).passthrough(),
} as const;

export type EventType = keyof typeof EVENT_DATA_SCHEMAS;
export const EVENT_TYPES = Object.keys(EVENT_DATA_SCHEMAS) as EventType[];

// Which service is allowed to send which event (the "Source" column of contracts.md, section 6)
export const EVENT_SOURCES: Record<EventType, string> = {
  order_created: 'webshop',
  rejected_demand: 'webshop',
  sent_to_print: 'warehouse',
  print_started: 'printing',
  printed: 'printing',
  print_breakdown: 'printing',
  print_repaired: 'printing',
  picked_up: 'dhl',
  in_transit: 'dhl',
  delivered: 'dhl',
  delivery_failed: 'dhl',
  po_dispatched: 'hongkong',
  shipment_unknown: 'dhl',
  stuck_in_customs: 'dhl',
  capacity_shortage: 'dhl',
  capacity_shortage_ended: 'dhl',
  low_stock: 'warehouse',
  low_stock_resolved: 'warehouse',
  goods_received: 'warehouse',
  customs_hold: 'hongkong',
  customs_released: 'hongkong',
};

// The meta section from contracts.md, section 2
const metaSchema = z.object({
  message_id: z.string().uuid('must be a UUID'),
  message_type: z.string().min(1),
  source: z.string().min(1),
  sent_at: timestamp,
  version: z.literal(1),
  links: z.record(z.string()).optional(),
}).passthrough();

const envelopeSchema = z.object({
  meta: metaSchema,
  data: z.record(z.unknown()),
});

export interface ValidEvent {
  meta: z.infer<typeof metaSchema> & { message_type: EventType };
  data: Record<string, unknown>;
}

// Checks a POST /api/events body. Throws a ZodError (-> 400 VALIDATION_ERROR) when something is wrong.
export function parseEvent(body: unknown): ValidEvent {
  const envelope = envelopeSchema.parse(body);
  const type = envelope.meta.message_type;

  if (!(type in EVENT_DATA_SCHEMAS)) {
    throw new z.ZodError([{
      code: z.ZodIssueCode.custom,
      path: ['meta', 'message_type'],
      message: `unknown event type; expected one of: ${EVENT_TYPES.join(', ')}`,
    }]);
  }

  const eventType = type as EventType;
  if (envelope.meta.source !== EVENT_SOURCES[eventType]) {
    throw new z.ZodError([{
      code: z.ZodIssueCode.custom,
      path: ['meta', 'source'],
      message: `${eventType} must be sent by ${EVENT_SOURCES[eventType]}`,
    }]);
  }

  // Prefix the paths with "data", so details[].field says e.g. "data.order_number"
  const result = EVENT_DATA_SCHEMAS[eventType].safeParse(envelope.data);
  if (!result.success) {
    throw new z.ZodError(result.error.issues.map((issue) => ({ ...issue, path: ['data', ...issue.path] })));
  }

  return { meta: { ...envelope.meta, message_type: eventType }, data: envelope.data };
}

// The order numbers an event is about, used for the projection and for the order_number filter of the feed
export function orderNumbersOf(event: ValidEvent): string[] {
  const data = event.data;
  if (typeof data.order_number === 'string') return [data.order_number];
  if (Array.isArray(data.affected_order_numbers)) return data.affected_order_numbers as string[];
  return [];
}
