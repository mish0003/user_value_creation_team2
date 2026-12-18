import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { createMeta } from '../lib/messages.js';
import { formatOrderNumber } from '../lib/orderNumber.js';
import { cleanText, photoUrl } from '../lib/photos.js';
import { calculatePromisedDeliveryDate, isRequiredDateAllowed } from '../lib/deliveryDate.js';
import { customerTypeFor } from '../lib/accounts.js';
import { findShortfalls, linesOverLimit, MAX_B2C_QUANTITY_PER_LINE, numberLines, totalQuantityBySku, type RequestedLine } from '../lib/orderRules.js';
import {
  fetchAvailableQuantity,
  getControlTowerOrder,
  type ControlTowerOrder,
  fetchProducts,
  releaseReservation,
  reserveStock,
  type Product,
  type Shortfall,
} from './partnerClients.js';
import { outboxService, type DeliveryResult } from './OutboxService.js';
import { photoService } from './PhotoService.js';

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
  phone: string; // for questions about the order; goes to the control tower with the name and email of the account
  required_delivery_date?: string; // YYYY-MM-DD; empty means the promised date
}

// One order line with the product details from the warehouse and its personalisation (US-WS-05)
export interface PreparedLine {
  line_number: number;
  sku: string;
  quantity: number;
  product: Product;
  photoFile: string | null;
  text: string | null;
}

// The checked order, before anything is reserved or stored
export interface PreparedOrder {
  customerType: CustomerType;
  lines: PreparedLine[];
  promisedDeliveryDate: string;
  requiredDeliveryDate: string;
}

// The status of an order as the customer sees it (US-WS-10). available is false when the control tower
// could not be reached; tracking is null when it does not know the order (yet).
export interface OrderTracking {
  available: boolean;
  tracking: ControlTowerOrder | null;
}

export interface PlaceOrderResult {
  order: Awaited<ReturnType<OrderService['getOrders']>>[number];
  deliveries: DeliveryResult[];
}

// The message the customer sees when someone else bought the last units while they were ordering (US-WS-09)
export const NO_LONGER_AVAILABLE_MESSAGE = 'No longer available';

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

  // US-WS-10: the orders of one customer, newest first, or one of their orders. Never another customer's orders.
  async getCustomerOrders(customer: Customer, orderNumber?: string) {
    return prisma.order.findMany({
      where: { userId: customer.id, ...(orderNumber ? { orderNumber } : {}) },
      include: { items: { orderBy: { lineNumber: 'asc' } } },
      orderBy: { orderNumber: 'desc' },
    });
  }

  // US-WS-10: the status of each order comes from the control tower (contracts.md, section 7: pull when the
  // customer opens the page). All orders are asked at the same time. When the control tower is down,
  // the orders are still shown, with "status not available".
  async getTracking(orderNumbers: string[]): Promise<Map<string, OrderTracking>> {
    const results = await Promise.all(orderNumbers.map(async (orderNumber): Promise<[string, OrderTracking]> => {
      try {
        return [orderNumber, { available: true, tracking: await getControlTowerOrder(orderNumber) }];
      } catch {
        return [orderNumber, { available: false, tracking: null }];
      }
    }));
    return new Map(results);
  }

  // US-WS-07: the promised delivery date for an order placed now, and the earliest date the customer may choose
  getDeliveryDates(now = new Date()) {
    const promisedDeliveryDate = calculatePromisedDeliveryDate(now);
    return { promisedDeliveryDate, earliestRequiredDeliveryDate: promisedDeliveryDate };
  }

  // Checks everything about an order that can be checked without reserving stock:
  // every product exists, the quantities are allowed for this customer, and the required date is not too early.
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

    // US-WS-05: a customer can only put photos on an order that they uploaded themselves
    const photoFiles = input.lines.flatMap((line) => (line.photo_file ? [line.photo_file] : []));
    const notOwned = await photoService.notOwnedBy(photoFiles, customer);
    if (notOwned.size > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', 'One or more photos could not be found. Upload them again.', input.lines.flatMap((line, index) =>
        (line.photo_file && notOwned.has(line.photo_file) ? [{ field: `lines.${index}.photo_file`, message: 'Upload this photo again' }] : [])));
    }

    // US-WS-06: only a business account may order more than 1000 of a product
    const overLimit = linesOverLimit(input.lines, customerType);
    if (overLimit.length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', `You can order at most ${MAX_B2C_QUANTITY_PER_LINE} per product. For larger quantities, use a business account.`, overLimit.map((index) => ({
        field: `lines.${index}.quantity`, message: `must be at most ${MAX_B2C_QUANTITY_PER_LINE}`,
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

    const lines = numberLines(input.lines).map((line) => ({
      line_number: line.line_number,
      sku: line.sku,
      quantity: line.quantity,
      product: productBySku.get(line.sku)!,
      photoFile: line.photo_file ?? null,
      text: cleanText(line.text),
    }));
    return { customerType, lines, promisedDeliveryDate, requiredDeliveryDate };
  }

  // US-WS-08: the order summary the customer sees before confirming. It checks the stock at the warehouse
  // (nothing is reserved). When there is not enough, the order is rejected before it is confirmed:
  // the answer lists the available quantity per product, and the control tower gets rejected_demand.
  async reviewOrder(input: PlaceOrderInput, customer: Customer, now = new Date()): Promise<PreparedOrder> {
    const prepared = await this.prepareOrder(input, customer, now);

    const totals = totalQuantityBySku(input.lines);
    const available = await Promise.all([...totals].map(async ([sku, quantity]) => [sku, await fetchAvailableQuantity(sku, quantity)] as const));
    const shortfalls = findShortfalls(input.lines, new Map(available));
    if (shortfalls.length > 0) {
      await this.reportRejectedDemand(prepared.customerType, shortfalls);
      throw new AppError(409, 'INSUFFICIENT_STOCK', 'There is not enough stock for your order', shortfalls);
    }
    return prepared;
  }

  // Place order (contracts.md section 4, steps 1–2):
  // 1. check the order, 2. reserve the stock of all lines together, 3. store the order with its outgoing messages,
  // 4. send one print job per line to printing and order_created to the control tower.
  // The order belongs to the logged-in customer: a personal account orders B2C, a business account B2B (US-WS-01).
  async placeOrder(input: PlaceOrderInput, customer: Customer, now = new Date()): Promise<PlaceOrderResult> {
    const prepared = await this.prepareOrder(input, customer, now);
    const { customerType, lines, promisedDeliveryDate, requiredDeliveryDate } = prepared;

    const orderNumber = await this.claimOrderNumber(now.getUTCFullYear());
    const orderLines = lines.map(({ line_number, sku, quantity }) => ({ line_number, sku, quantity }));

    // Step 2 (US-WS-09): the order is only stored after the warehouse reserved every line. The warehouse reserves
    // all lines in one transaction, so two customers can never both get the last unit. When the reservation fails,
    // the customer sees "No longer available", the control tower gets rejected_demand, and no order is stored.
    let reservationRefs: Map<number, string>;
    try {
      const reservations = await reserveStock(orderNumber, orderLines);
      reservationRefs = new Map(reservations.map((r) => [r.line_number, r.reservation_ref]));
    } catch (error) {
      if (error instanceof AppError && error.code === 'INSUFFICIENT_STOCK') {
        const shortfalls = toShortfalls(error.details, orderLines);
        await this.reportRejectedDemand(customerType, shortfalls);
        throw new AppError(409, 'INSUFFICIENT_STOCK', NO_LONGER_AVAILABLE_MESSAGE, shortfalls);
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
            contactPhone: input.phone,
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
                photoPath: line.photoFile,
                personalisationText: line.text,
              })),
            },
          },
          include: { items: { orderBy: { lineNumber: 'asc' } } },
        });

        // One print job per order line (contracts.md, section 5.2). Every line goes through printing (contracts.md 1.2);
        // a personalised line carries where printing can download the photo, and/or the text (US-WS-14).
        const printJobs = lines.map((line) => ({
          meta: createMeta('create_print_job'),
          data: {
            order_number: orderNumber,
            line_number: line.line_number,
            sku: line.sku,
            product_type: line.product.name,
            size: line.product.size,
            quantity: line.quantity,
            photo_url: photoUrl(line.photoFile),
            text: line.text,
            delivery_address: address,
          },
        }));

        // Event for the control tower: new order, status received_reserved (contracts.md, section 6).
        // company_name is the company of a business account (US-WS-06), null for B2C.
        // contact is the customer who placed the order, so the control tower can reach them; the recipient can be someone else.
        const orderCreated = {
          meta: createMeta('order_created'),
          data: {
            order_number: orderNumber,
            customer_type: customerType,
            company_name: customer.companyName,
            contact: {
              name: `${customer.firstName} ${customer.lastName}`,
              email: customer.email,
              phone: input.phone,
            },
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

  // Hands out the next order number of the year in one SQL statement, so two orders placed at the same moment
  // never get the same number. The first time in a year it continues after the highest stored order number
  // (e.g. the seeded demo orders); after that it always continues after both the counter and the stored orders.
  // A number of an order that was rejected is not used again.
  async claimOrderNumber(year: number): Promise<string> {
    const prefix = `ORD-${year}-%`;
    const rows = await prisma.$queryRaw<{ last_number: number | bigint }[]>`
      INSERT INTO order_number_counters (year, last_number)
      VALUES (${year}, COALESCE((SELECT MAX(CAST(substr(order_number, 10) AS INTEGER)) FROM orders WHERE order_number LIKE ${prefix}), 0) + 1)
      ON CONFLICT (year) DO UPDATE SET last_number = MAX(order_number_counters.last_number + 1, excluded.last_number)
      RETURNING last_number`;
    return formatOrderNumber(year, Number(rows[0].last_number));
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
