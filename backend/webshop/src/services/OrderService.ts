import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { createMeta } from '../lib/messages.js';
import { nextOrderNumber } from '../lib/orderNumber.js';
import { calculatePromisedDeliveryDate, isRequiredDateAllowed } from '../lib/deliveryDate.js';
import { DEMO_CUSTOMER } from '../lib/partners.js';
import { fetchProducts, releaseReservation, reserveStock, type Shortfall } from './partnerClients.js';
import { outboxService, type DeliveryResult } from './OutboxService.js';

// The delivery address as the customer enters it (the Address object from contracts.md, section 2)
export interface AddressInput {
  recipient_name: string;
  street: string;
  house_number: string;
  postal_code: string;
  city: string;
  country: string;
}

// What the order form sends: one product, a quantity and an address (T16)
export interface PlaceOrderInput {
  sku: string;
  quantity: number;
  delivery_address: AddressInput;
  required_delivery_date?: string; // YYYY-MM-DD; empty means the promised date
}

export interface PlaceOrderResult {
  order: Awaited<ReturnType<OrderService['getOrders']>>[number];
  deliveries: DeliveryResult[];
}

// Reads the shortfall per line from the warehouse's 409 details, for the rejected_demand event
function toShortfalls(details: unknown[] | undefined, sku: string, quantity: number): Shortfall[] {
  const lines = (details ?? []).filter(
    (d): d is Shortfall => typeof d === 'object' && d !== null && typeof (d as Shortfall).sku === 'string',
  );
  return lines.length > 0 ? lines : [{ sku, requested: quantity, available: 0 }];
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

  // Place order (T16, contracts.md section 4, steps 1–2):
  // 1. look up the product at the warehouse, 2. reserve the stock, 3. store the order with its outgoing messages,
  // 4. send one print job per line to printing and order_created to the control tower.
  async placeOrder(input: PlaceOrderInput, now = new Date()): Promise<PlaceOrderResult> {
    // Step 1: product and price come from the warehouse (WH-13); the price is copied into the order
    const products = await fetchProducts();
    const product = products.find((p) => p.sku === input.sku);
    if (!product) {
      throw new AppError(400, 'VALIDATION_ERROR', `Product ${input.sku} does not exist`, [
        { field: 'sku', message: 'unknown product' },
      ]);
    }

    // Business rule: promised = order date + 5 working days; the required date may not be earlier
    const promisedDeliveryDate = calculatePromisedDeliveryDate(now);
    const requiredDeliveryDate = input.required_delivery_date || promisedDeliveryDate;
    if (!isRequiredDateAllowed(requiredDeliveryDate, promisedDeliveryDate)) {
      throw new AppError(400, 'VALIDATION_ERROR', `The required delivery date may not be before ${promisedDeliveryDate}`, [
        { field: 'required_delivery_date', message: `must be ${promisedDeliveryDate} or later` },
      ]);
    }

    const year = now.getUTCFullYear();
    const last = await prisma.order.findFirst({
      where: { orderNumber: { startsWith: `ORD-${year}-` } },
      orderBy: { orderNumber: 'desc' },
      select: { orderNumber: true },
    });
    const orderNumber = nextOrderNumber(last?.orderNumber ?? null, year);
    const lines = [{ line_number: 1, sku: product.sku, quantity: input.quantity }];

    // Step 2: reserve the stock. On 409 the customer sees the available quantity,
    // the control tower gets rejected_demand, and no order is stored (contracts.md, section 4, step 1).
    let reservationRef: string;
    try {
      const reservations = await reserveStock(orderNumber, lines);
      reservationRef = reservations[0].reservation_ref;
    } catch (error) {
      if (error instanceof AppError && error.code === 'INSUFFICIENT_STOCK') {
        await this.reportRejectedDemand(toShortfalls(error.details, product.sku, input.quantity));
      }
      throw error;
    }

    // Step 3: store the order and its two messages in one transaction, so a message is never lost
    const address = input.delivery_address;
    let created;
    try {
      created = await prisma.$transaction(async (tx) => {
        const customer = await tx.user.upsert({
          where: { email: DEMO_CUSTOMER.email },
          update: {},
          create: {
            email: DEMO_CUSTOMER.email,
            passwordHash: 'not-set',
            firstName: DEMO_CUSTOMER.firstName,
            lastName: DEMO_CUSTOMER.lastName,
            accountType: DEMO_CUSTOMER.accountType,
          },
        });

        const order = await tx.order.create({
          data: {
            orderNumber,
            userId: customer.id,
            customerType: DEMO_CUSTOMER.customerType,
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
              create: [{
                lineNumber: 1,
                sku: product.sku,
                quantity: input.quantity,
                unitPriceCents: product.unit_price_cents,
                reservationRef,
              }],
            },
          },
          include: { items: { orderBy: { lineNumber: 'asc' } } },
        });

        // One print job per order line (contracts.md, section 5.2). No personalisation in the prototype.
        const printJob = {
          meta: createMeta('create_print_job'),
          data: {
            order_number: orderNumber,
            line_number: 1,
            sku: product.sku,
            product_type: product.name,
            size: product.size,
            quantity: input.quantity,
            photo_url: null,
            text: null,
            delivery_address: address,
          },
        };

        // Event for the control tower: new order, status received_reserved (contracts.md, section 6)
        const orderCreated = {
          meta: createMeta('order_created'),
          data: {
            order_number: orderNumber,
            customer_type: DEMO_CUSTOMER.customerType,
            lines: [{ ...lines[0], unit_price_cents: product.unit_price_cents }],
            delivery_address: address,
            required_delivery_date: requiredDeliveryDate,
            promised_delivery_date: promisedDeliveryDate,
          },
        };

        const messages = [];
        for (const [target, envelope] of [['printing', printJob], ['controltower', orderCreated]] as const) {
          messages.push(await tx.outboxMessage.create({
            data: { orderId: order.id, target, messageType: envelope.meta.message_type, payload: JSON.stringify(envelope) },
          }));
        }
        return { order, messages };
      });
    } catch (error) {
      // The order could not be stored, so give the reserved stock back
      await releaseReservation(reservationRef);
      throw error;
    }

    // Step 4: send right away. Anything that fails stays in the outbox and is retried automatically.
    const deliveries = await outboxService.deliver(created.messages);
    return { order: created.order, deliveries };
  }

  // rejected_demand to the control tower (contracts.md, section 6). No order is stored, so orderId stays null.
  private async reportRejectedDemand(shortfalls: Shortfall[]): Promise<void> {
    const envelope = {
      meta: createMeta('rejected_demand'),
      data: {
        customer_type: DEMO_CUSTOMER.customerType,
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
