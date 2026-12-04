import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { createMeta } from '../lib/messages.js';
import { nextOrderNumber } from '../lib/orderNumber.js';
import { calculatePromisedDeliveryDate, isRequiredDateAllowed } from '../lib/deliveryDate.js';
import { customerTypeFor } from '../lib/accounts.js';
import { numberLines, totalQuantityBySku, type RequestedLine } from '../lib/orderRules.js';
import {
  fetchProducts,
  releaseReservation,
  reserveStock,
  type Product,
  type Shortfall,
} from './partnerClients.js';
import { outboxService, type DeliveryResult } from './OutboxService.js';
import type { Customer, CustomerType } from '../types/index.js';

// The delivery address as the customer enters it (the Address object from contracts.md, section 2)
export interface AddressInput {
  recipient_name: string;
  street: string;
  house_number: string;
  postal_code: string;
  city: string;
  country: string;
}

// What the order page sends: one or more products, each with a quantity, and an address (US-WS-04)
export interface PlaceOrderInput {
  lines: RequestedLine[];
  delivery_address: AddressInput;
  required_delivery_date?: string; // YYYY-MM-DD; empty means the promised date
}

// One order line with the product details from the warehouse
export interface PreparedLine {
  line_number: number;
  sku: string;
  quantity: number;
  product: Product;
}

// The checked order, before anything is reserved or stored
export interface PreparedOrder {
  customerType: CustomerType;
  lines: PreparedLine[];
  promisedDeliveryDate: string;
  requiredDeliveryDate: string;
}

export interface PlaceOrderResult {
  order: Awaited<ReturnType<OrderService['getOrders']>>[number];
  deliveries: DeliveryResult[];
}

// Reads the shortfall per product from the warehouse's 409 details, for the rejected_demand event
function toShortfalls(details: unknown[] | undefined, lines: RequestedLine[]): Shortfall[] {
  const shortfalls = (details ?? []).filter(
    (d): d is Shortfall => typeof d === 'object' && d !== null && typeof (d as Shortfall).sku === 'string',
  );
  if (shortfalls.length > 0) return shortfalls;
  return [...totalQuantityBySku(lines)].map(([sku, requested]) => ({ sku, requested, available: 0 }));
}

export class OrderService {
  // Returns all orders with their lines, or only one order when an order number is given.
  // Newest order first; the lines of an order are sorted by line number.
  async getOrders(orderNumber?: string) {
    return prisma.order.findMany({
      where: orderNumber ? { orderNumber } : {},
      include: { items: { orderBy: { lineNumber: 'asc' } } },
      orderBy: { orderNumber: 'desc' },
    });
  }

  // US-WS-07: the promised delivery date for an order placed now, and the earliest date the customer may choose
  getDeliveryDates(now = new Date()) {
    const promisedDeliveryDate = calculatePromisedDeliveryDate(now);
    return { promisedDeliveryDate, earliestRequiredDeliveryDate: promisedDeliveryDate };
  }

  // Checks everything about an order that can be checked without reserving stock:
  // every product exists and the required date is not too early.
  async prepareOrder(input: PlaceOrderInput, customer: Customer, now = new Date()): Promise<PreparedOrder> {
    const customerType = customerTypeFor(customer.accountType);

    // Product, size, colour and price come from the warehouse (WH-13); the price is copied into the order
    const products = await fetchProducts();
    const productBySku = new Map(products.map((p) => [p.sku, p]));
    const unknown = input.lines.flatMap((line, index) => (productBySku.has(line.sku) ? [] : [index]));
    if (unknown.length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'One or more products do not exist', unknown.map((index) => ({
        field: `lines.${index}.sku`, message: `Product ${input.lines[index].sku} does not exist`,
      })));
    }

    // US-WS-07: promised = order date + 5 working days; the required date may not be earlier
    const { promisedDeliveryDate } = this.getDeliveryDates(now);
    const requiredDeliveryDate = input.required_delivery_date || promisedDeliveryDate;
    if (!isRequiredDateAllowed(requiredDeliveryDate, promisedDeliveryDate)) {
      throw new AppError(400, 'VALIDATION_ERROR', `The required delivery date may not be before ${promisedDeliveryDate}`, [
        { field: 'required_delivery_date', message: `must be ${promisedDeliveryDate} or later` },
      ]);
    }

    const lines = numberLines(input.lines).map((line) => ({ ...line, product: productBySku.get(line.sku)! }));
    return { customerType, lines, promisedDeliveryDate, requiredDeliveryDate };
  }

  // US-WS-07: the order summary the customer sees before confirming, with both delivery dates.
  // Nothing is reserved or stored yet.
  async reviewOrder(input: PlaceOrderInput, customer: Customer, now = new Date()): Promise<PreparedOrder> {
    return this.prepareOrder(input, customer, now);
  }

  // Place order (contracts.md section 4, steps 1–2):
  // 1. check the order, 2. reserve the stock of all lines together, 3. store the order with its outgoing messages,
  // 4. send one print job per line to printing and order_created to the control tower.
  // The order belongs to the logged-in customer: a personal account orders B2C, a business account B2B (US-WS-01).
  async placeOrder(input: PlaceOrderInput, customer: Customer, now = new Date()): Promise<PlaceOrderResult> {
    const prepared = await this.prepareOrder(input, customer, now);
    const { customerType, lines, promisedDeliveryDate, requiredDeliveryDate } = prepared;

    const year = now.getUTCFullYear();
    const last = await prisma.order.findFirst({
      where: { orderNumber: { startsWith: `ORD-${year}-` } },
      orderBy: { orderNumber: 'desc' },
      select: { orderNumber: true },
    });
    const orderNumber = nextOrderNumber(last?.orderNumber ?? null, year);
    const orderLines = lines.map(({ line_number, sku, quantity }) => ({ line_number, sku, quantity }));

    // Step 2: the order is only stored after the warehouse reserved every line (all lines together, or none).
    // On 409 the customer sees the available quantity, the control tower gets rejected_demand,
    // and no order is stored (contracts.md, section 4, step 1).
    let reservationRefs: Map<number, string>;
    try {
      const reservations = await reserveStock(orderNumber, orderLines);
      reservationRefs = new Map(reservations.map((r) => [r.line_number, r.reservation_ref]));
    } catch (error) {
      if (error instanceof AppError && error.code === 'INSUFFICIENT_STOCK') {
        await this.reportRejectedDemand(customerType, toShortfalls(error.details, orderLines));
      }
      throw error;
    }

    // Step 3: store the order and all its messages in one transaction, so a message is never lost
    const address = input.delivery_address;
    let created;
    try {
      created = await prisma.$transaction(async (tx) => {
        const order = await tx.order.create({
          data: {
            orderNumber,
            userId: customer.id,
            customerType,
            recipientName: address.recipient_name,
            street: address.street,
            houseNumber: address.house_number,
            postalCode: address.postal_code,
            city: address.city,
            country: address.country,
            requiredDeliveryDate,
            promisedDeliveryDate,
            createdAt: now,
            items: {
              create: lines.map((line) => ({
                lineNumber: line.line_number,
                sku: line.sku,
                quantity: line.quantity,
                unitPriceCents: line.product.unit_price_cents,
                reservationRef: reservationRefs.get(line.line_number) ?? null,
              })),
            },
          },
          include: { items: { orderBy: { lineNumber: 'asc' } } },
        });

        // One print job per order line (contracts.md, section 5.2). Every line goes through printing.
        const printJobs = lines.map((line) => ({
          meta: createMeta('create_print_job'),
          data: {
            order_number: orderNumber,
            line_number: line.line_number,
            sku: line.sku,
            product_type: line.product.name,
            size: line.product.size,
            quantity: line.quantity,
            photo_url: null,
            text: null,
            delivery_address: address,
          },
        }));

        // Event for the control tower: new order, status received_reserved (contracts.md, section 6)
        const orderCreated = {
          meta: createMeta('order_created'),
          data: {
            order_number: orderNumber,
            customer_type: customerType,
            lines: lines.map((line) => ({
              line_number: line.line_number,
              sku: line.sku,
              quantity: line.quantity,
              unit_price_cents: line.product.unit_price_cents,
            })),
            delivery_address: address,
            required_delivery_date: requiredDeliveryDate,
            promised_delivery_date: promisedDeliveryDate,
          },
        };

        const outgoing = [
          ...printJobs.map((envelope) => ['printing', envelope] as const),
          ['controltower', orderCreated] as const,
        ];
        const messages = [];
        for (const [target, envelope] of outgoing) {
          messages.push(await tx.outboxMessage.create({
            data: { orderId: order.id, target, messageType: envelope.meta.message_type, payload: JSON.stringify(envelope) },
          }));
        }
        return { order, messages };
      });
    } catch (error) {
      // The order could not be stored, so give all reserved stock back
      await Promise.all([...reservationRefs.values()].map((ref) => releaseReservation(ref)));
      throw error;
    }

    // Step 4: send right away. Anything that fails stays in the outbox and is retried automatically.
    const deliveries = await outboxService.deliver(created.messages);
    return { order: created.order, deliveries };
  }

  // rejected_demand to the control tower (contracts.md, section 6). No order is stored, so orderId stays null.
  private async reportRejectedDemand(customerType: CustomerType, shortfalls: Shortfall[]): Promise<void> {
    const envelope = {
      meta: createMeta('rejected_demand'),
      data: {
        customer_type: customerType,
        lines: shortfalls.map((s) => ({ sku: s.sku, requested: s.requested, available: s.available })),
      },
    };
    const message = await prisma.outboxMessage.create({
      data: { target: 'controltower', messageType: 'rejected_demand', payload: JSON.stringify(envelope) },
    });
    await outboxService.deliver([message]);
  }
}

export const orderService = new OrderService();
