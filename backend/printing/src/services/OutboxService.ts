import { prisma } from '../lib/prisma.js';
import { createMeta } from '../lib/messages.js';
import { getControlTowerUrl, getDhlUrl } from '../lib/partners.js';
import { findCustomerShipment, PARTNER_TIMEOUT_MS, postBooking, postEnvelope } from './partnerClients.js';

// #288: the outbox, copied from the web shop (client feedback 14 Dec: "copy the outbox + retry pattern").
// Every message to the control tower is saved first and sent afterwards. When the control tower is down,
// the message stays in the outbox and is sent again later, so the control tower never gets out of sync.

// Every 10 seconds, messages that could not be delivered yet are sent again
export const RETRY_INTERVAL_MS = 10_000;

// How long a sender may hold a message. Longer than one send can take, so a claim only runs out
// when the service stopped while sending; then the message is free to be sent again.
export const CLAIM_MS = PARTNER_TIMEOUT_MS + 25_000;

// Where each outbox target receives its messages: events to the control tower (contracts.md, section 6)
// and, since S3-19, the DHL booking of a printed order (contracts.md, section 5.3)
export type OutboxTarget = 'controltower' | 'dhl';
export function targetUrl(target: string): string {
  if (target === 'controltower') {
    return `${getControlTowerUrl()}/events`;
  }
  if (target === 'dhl') {
    return `${getDhlUrl()}/bookings`;
  }
  throw new Error(`Unknown outbox target ${target}`);
}

// What sending a DHL booking gave: the shipment number (null = not booked yet, the outbox tries again)
// and whether the control tower got the "printed" event right away
export interface BookingResult {
  shipmentId: string | null;
  controlTowerNotified: boolean;
}

// The fields of an outbox row that sending needs
export interface OutboxRow {
  id: number;
  target: string;
  messageType: string;
  payload: string;
}

// The part of the database that save() needs: the normal client, or a transaction,
// so the event is saved in the same step as the status change it is about (review #289)
export type OutboxDatabase = Pick<typeof prisma, 'outboxMessage'>;

// The order number inside a saved message
function orderNumberOf(message: OutboxRow): string {
  return (JSON.parse(message.payload) as { data: { order_number: string } }).data.order_number;
}

export class OutboxService {
  // Saves one event for the control tower, with its meta (and so its message_id) made once, right now.
  // Every retry later sends exactly this text, so the control tower can see it is the same message.
  // The new message is claimed at once for the caller, who sends it with deliverNow() right after the commit.
  // So the retry timer cannot take it first (review #289). If the service stops before that,
  // the claim runs out and the timer sends the message.
  async save(
    messageType: string,
    data: object,
    database: OutboxDatabase = prisma,
    target: OutboxTarget = 'controltower',
  ): Promise<OutboxRow> {
    const payload = JSON.stringify({ meta: createMeta(messageType), data });
    return database.outboxMessage.create({
      data: { target, messageType, payload, claimedUntil: new Date(Date.now() + CLAIM_MS) },
    });
  }

  // Sends one message that was just saved (and so is already claimed by the caller).
  // Returns true when the partner has it now; false = it stays in the outbox and is sent again later.
  async deliverNow(message: OutboxRow): Promise<boolean> {
    return this.send(message);
  }

  // S3-19: sends a DHL booking that was just saved, for the "Printed / ready to ship" click.
  // Says what happened, so the page can show the shipment number, or that the booking follows automatically.
  async deliverBookingNow(message: OutboxRow): Promise<BookingResult> {
    return this.sendBooking(message);
  }

  // Sends messages and records the result. Returns true per message when the control tower has it.
  // A failed message stays unsent and is retried later. A message that was delivered meanwhile,
  // or that is being sent right now, is skipped.
  async deliver(messages: OutboxRow[]): Promise<boolean[]> {
    const delivered: boolean[] = [];

    for (const message of messages) {
      if (!(await this.claim(message.id))) continue;
      delivered.push(await this.send(message));
    }

    return delivered;
  }

  // Sends one claimed message and records the result: sent, or the error for the next try
  private async send(message: OutboxRow): Promise<boolean> {
    if (message.target === 'dhl') {
      return (await this.sendBooking(message)).shipmentId !== null;
    }
    const error = await postEnvelope(targetUrl(message.target), message.payload);
    await prisma.outboxMessage.update({
      where: { id: message.id },
      data: error === null
        ? { attempts: { increment: 1 }, sentAt: new Date(), lastError: null, claimedUntil: null }
        : { attempts: { increment: 1 }, lastError: error, claimedUntil: null },
    });
    if (error !== null) {
      console.error(`Outbox: ${message.messageType} to ${message.target} not delivered (${error}); will retry`);
    }
    return error === null;
  }

  // S3-19: sends one claimed DHL booking. First it asks DHL if the order already has a shipment to the customer:
  // then DHL made the booking before but its answer did not reach us (for example a timeout), and we use that
  // shipment instead of booking twice. Only when DHL has none, the saved booking is sent.
  private async sendBooking(message: OutboxRow): Promise<BookingResult> {
    const orderNumber = orderNumberOf(message);
    const existing = await findCustomerShipment(orderNumber);
    const answer = existing.error !== null || existing.shipmentId !== null
      ? existing
      : await postBooking(message.payload);

    if (answer.shipmentId === null) {
      await prisma.outboxMessage.update({
        where: { id: message.id },
        data: { attempts: { increment: 1 }, lastError: answer.error, claimedUntil: null },
      });
      console.error(`Outbox: DHL booking for ${orderNumber} not made (${answer.error}); will retry`);
      return { shipmentId: null, controlTowerNotified: false };
    }

    const printedEvent = await this.afterBooking(message, orderNumber, answer.shipmentId);
    // Step 9: tell the control tower once, only now that the booking exists (BR4). If it is down, the outbox sends it later.
    const controlTowerNotified = printedEvent === null ? true : await this.send(printedEvent);
    return { shipmentId: answer.shipmentId, controlTowerNotified };
  }

  // S3-19: what happens once DHL has the booking, all in one transaction, so it is done completely or not at all:
  // the booking counts as sent, every printed job of the order without a shipment gets the shipment number,
  // and the "printed" event for the control tower is saved (US-PR-09: once per order).
  // Returns that event, or null when the jobs already had the shipment number (then the event was saved before).
  private async afterBooking(message: OutboxRow, orderNumber: string, shipmentId: string): Promise<OutboxRow | null> {
    return prisma.$transaction(async (tx) => {
      await tx.outboxMessage.update({
        where: { id: message.id },
        data: { attempts: { increment: 1 }, sentAt: new Date(), lastError: null, claimedUntil: null },
      });
      const jobsToShip = await tx.printJob.findMany({
        where: { orderNumber, status: 'printed', shipmentId: null },
        orderBy: { lineNumber: 'asc' },
      });
      if (jobsToShip.length === 0) return null;

      await tx.printJob.updateMany({ where: { id: { in: jobsToShip.map((job) => job.id) } }, data: { shipmentId } });
      return this.save('printed', {
        order_number: orderNumber,
        print_job_ids: jobsToShip.map((job) => job.id),
      }, tx);
    });
  }

  // Takes the message for this sender in one SQL statement: only when it is still unsent and nobody else holds it.
  // Checking and claiming in one step means the retry timer and a button click can never send the same message
  // at the same moment. Returns false when the message is not ours to send.
  private async claim(id: number): Promise<boolean> {
    const now = new Date();
    const { count } = await prisma.outboxMessage.updateMany({
      where: { id, sentAt: null, OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
      data: { claimedUntil: new Date(now.getTime() + CLAIM_MS) },
    });
    return count === 1;
  }

  // Sends every message that was not delivered yet, oldest first, so the control tower gets them in the right order
  async deliverPending(): Promise<boolean[]> {
    const pending = await prisma.outboxMessage.findMany({
      where: { sentAt: null },
      orderBy: { id: 'asc' },
    });
    return this.deliver(pending);
  }

  // Starts the automatic retry. Messages left over from before a restart are sent straight away,
  // then every intervalMs. Returns a function that stops it (used by the tests).
  startRetrying(intervalMs = RETRY_INTERVAL_MS): () => void {
    this.deliverPending().catch((error) => console.error('Outbox retry failed:', error));
    const timer = setInterval(() => {
      this.deliverPending().catch((error) => console.error('Outbox retry failed:', error));
    }, intervalMs);
    timer.unref(); // do not keep the service running just for the retry timer
    return () => clearInterval(timer);
  }
}

export const outboxService = new OutboxService();
