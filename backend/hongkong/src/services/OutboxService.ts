import { prisma } from '../lib/prisma.js';
import { createMeta } from '../lib/messages.js';
import { getControlTowerUrl } from '../lib/partners.js';
import { getDhlBookingsUrl } from '../lib/dhl.js';
import { hasDhlBooking } from './dhlClient.js';

// The outbox of the Hong Kong service (S3-17), copied from the DHL outbox (backend/dhl/src/services/OutboxService.ts),
// which follows the web shop outbox. A message is saved first and then sent. When the partner cannot be reached,
// it stays in the table and is sent again every 10 seconds, with the same meta.message_id, until it arrives.
// Two additions for Hong Kong: a DHL booking is only sent when DHL does not have it yet (see post), and a delivered
// po_dispatched marks the shipment's dispatch notice as sent (see afterDelivered).

// Every 10 seconds, messages that could not be delivered yet are sent again
export const RETRY_INTERVAL_MS = 10_000;
// Wait at most 5 seconds for a partner, so the supplier never waits forever
export const PARTNER_TIMEOUT_MS = 5_000;
// How long a sender may hold a message: longer than one send can take, so a claim only runs out when the
// service stopped while sending; then the retry timer picks the message up again
export const CLAIM_MS = PARTNER_TIMEOUT_MS + 25_000;

export type OutboxTarget = 'controltower' | 'dhl';

// The fields of an outbox row that sending needs
export interface OutboxRow {
  id: number;
  target: string;
  messageType: string;
  payload: string;
}

export interface DeliveryResult {
  target: string;
  message_type: string;
  delivered: boolean;
  error: string | null;
}

// The normal Prisma client, or the one of a transaction, so a message can be saved together with the change it is about
type OutboxDatabase = Pick<typeof prisma, 'outboxMessage'>;

interface PartnerAnswer {
  error?: { message?: string };
}

// Where each target receives its messages: the control tower's events (contracts.md, section 6) and DHL's bookings
export function targetUrl(target: string): string {
  switch (target) {
    case 'controltower':
      return `${getControlTowerUrl()}/events`;
    case 'dhl': {
      const url = getDhlBookingsUrl();
      if (!url) throw new Error('DHL_URL is not set');
      return url;
    }
    default:
      throw new Error(`Unknown outbox target: ${target}`);
  }
}

// Sends one saved JSON envelope to a partner. Returns null when it was delivered, or the reason why not.
// A 409 counts as delivered: the partner already has this message (contracts.md, section 2).
export async function postEnvelope(url: string, payload: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: payload,
      signal: AbortSignal.timeout(PARTNER_TIMEOUT_MS),
    });
    if (res.ok || res.status === 409) return null;
    const body = (await res.json().catch(() => null)) as PartnerAnswer | null;
    return `HTTP ${res.status}${body?.error?.message ? `: ${body.error.message}` : ''}`;
  } catch (err) {
    return err instanceof Error ? err.message : 'unknown error';
  }
}

export class OutboxService {
  // Saves a message with its meta.message_id, made once here (or given, e.g. the shipment's po_dispatched id),
  // and claims it for the caller, who sends it right away with deliverNow.
  async save(
    target: OutboxTarget,
    messageType: string,
    data: Record<string, unknown>,
    db: OutboxDatabase = prisma,
    messageId?: string,
  ): Promise<OutboxRow> {
    const payload = JSON.stringify({ meta: createMeta(messageType, messageId), data });
    return db.outboxMessage.create({
      data: {
        target,
        messageType,
        payload,
        claimedUntil: new Date(Date.now() + CLAIM_MS),
      },
    });
  }

  // Sends messages that were just saved and are already claimed by this caller
  async deliverNow(messages: OutboxRow[]): Promise<DeliveryResult[]> {
    const results: DeliveryResult[] = [];
    for (const message of messages) {
      results.push(await this.send(message));
    }
    return results;
  }

  // Sends messages that may also be picked up by someone else (the retry timer, or the Resend button):
  // a message that was delivered meanwhile, or that another sender holds right now, is skipped
  async deliver(messages: OutboxRow[]): Promise<DeliveryResult[]> {
    const results: DeliveryResult[] = [];
    for (const message of messages) {
      if (!(await this.claim(message.id))) continue;
      results.push(await this.send(message));
    }
    return results;
  }

  // Sends one message and records the result. A failed message stays unsent and is retried later.
  private async send(message: OutboxRow): Promise<DeliveryResult> {
    const error = await this.post(message);
    await prisma.outboxMessage.update({
      where: { id: message.id },
      data:
        error === null
          ? { attempts: { increment: 1 }, sentAt: new Date(), lastError: null, claimedUntil: null }
          : { attempts: { increment: 1 }, lastError: error, claimedUntil: null },
    });

    if (error === null) {
      await this.afterDelivered(message);
    } else {
      console.error(`Outbox: ${message.messageType} to ${message.target} not delivered (${error}); will retry`);
    }

    return { target: message.target, message_type: message.messageType, delivered: error === null, error };
  }

  // The control tower recognises a repeated message_id, but DHL does not: a create_booking sent again would book
  // the transport twice (e.g. when DHL booked it, but its answer came after our 5 second timeout). So before a booking
  // goes out, DHL is asked whether this purchase order already has one; then the message counts as delivered.
  private async post(message: OutboxRow): Promise<string | null> {
    if (message.target === 'dhl' && message.messageType === 'create_booking') {
      const poNumber = (JSON.parse(message.payload) as { data: { order_number: string } }).data.order_number;
      try {
        if (await hasDhlBooking(poNumber)) return null;
      } catch (err) {
        return err instanceof Error ? err.message : 'unknown error';
      }
    }
    return postEnvelope(targetUrl(message.target), message.payload);
  }

  // A delivered dispatch notice is marked on its shipment (found by the message_id it stores), so the page shows
  // "dispatch notice sent" also when the notice only got through on a retry
  private async afterDelivered(message: OutboxRow): Promise<void> {
    if (message.messageType !== 'po_dispatched') return;
    const messageId = (JSON.parse(message.payload) as { meta: { message_id: string } }).meta.message_id;
    await prisma.shipment.updateMany({
      where: { poDispatchedMessageId: messageId, poDispatchedSentAt: null },
      data: { poDispatchedSentAt: new Date() },
    });
  }

  // Takes the message for this sender in one SQL statement: only when it is still unsent and nobody else holds it.
  // Returns false when the message is not ours to send.
  private async claim(id: number): Promise<boolean> {
    const now = new Date();
    const { count } = await prisma.outboxMessage.updateMany({
      where: { id, sentAt: null, OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
      data: { claimedUntil: new Date(now.getTime() + CLAIM_MS) },
    });
    return count === 1;
  }

  // Sends every message that was not delivered yet, oldest first
  async deliverPending(): Promise<DeliveryResult[]> {
    const pending = await prisma.outboxMessage.findMany({
      where: { sentAt: null },
      orderBy: { id: 'asc' },
    });
    return this.deliver(pending);
  }

  // Starts the automatic retry. Messages left over from before a restart are sent straight away,
  // then every intervalMs. Returns a function that stops it (used by the tests).
  startRetrying(intervalMs = RETRY_INTERVAL_MS): () => void {
    this.deliverPending().catch((err) => console.error('Outbox retry failed:', err));
    const timer = setInterval(() => {
      this.deliverPending().catch((err) => console.error('Outbox retry failed:', err));
    }, intervalMs);
    timer.unref(); // do not keep the process alive just for the retry timer
    return () => clearInterval(timer);
  }
}

export const outboxService = new OutboxService();
