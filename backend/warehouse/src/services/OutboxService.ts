import { prisma } from '../lib/prisma.js';
import { createMeta } from '../lib/messages.js';
import { getControlTowerUrl, getDhlUrl, getHongKongUrl } from '../lib/partners.js';
import { PARTNER_TIMEOUT_MS, postEnvelope } from './partnerClients.js';

// Copied from the web shop's outbox (S3-13). Every message to another service is saved in outbox_messages first,
// in the same database transaction as the change it reports, then sent. A message that could not be delivered
// is sent again until the partner accepts it, always with the same meta.message_id, so the partner can see a
// repeat and process it only once (contracts.md, section 2).

// Every 10 seconds, messages that could not be delivered yet are sent again
export const RETRY_INTERVAL_MS = 10_000;

// How long a sender may hold a message. Longer than one send can take, so a claim only runs out when the
// process that holds it has stopped; then another sender picks the message up again.
export const CLAIM_MS = PARTNER_TIMEOUT_MS + 25_000;

// The partners the warehouse sends messages to
export type OutboxTarget = 'controltower' | 'dhl' | 'hongkong';

// Where each outbox target receives its messages (contracts.md, sections 5.3, 5.4 and 6)
export function targetUrl(target: string): string {
  switch (target) {
    case 'controltower':
      return `${getControlTowerUrl()}/events`;
    case 'dhl':
      return `${getDhlUrl()}/bookings`;
    case 'hongkong':
      return `${getHongKongUrl()}/purchase-orders`;
    default:
      throw new Error(`Unknown outbox target ${target}`);
  }
}

// The fields of a new outbox row: the full envelope with a new meta.message_id, which every retry keeps
export function outboxEntry(target: OutboxTarget, messageType: string, data: object) {
  return { target, messageType, payload: JSON.stringify({ meta: createMeta(messageType), data }) };
}

// The fields of an outbox row that sending needs
export interface OutboxRow {
  id: number;
  target: string;
  messageType: string;
  payload: string;
}

export interface DeliveryResult {
  id: number;
  target: string;
  message_type: string;
  delivered: boolean;
  error: string | null;
  answer: unknown; // the "data" of the partner's answer, e.g. DHL's shipment id; null when not delivered now
}

export class OutboxService {
  // Sends the given messages right away (after the change they report is saved) and says for each whether it
  // arrived. Older messages to the same partner that are still waiting go first, so a partner always gets the
  // warehouse's messages in the order they were made (e.g. never low_stock_resolved before its low_stock).
  async deliver(messages: OutboxRow[]): Promise<DeliveryResult[]> {
    if (messages.length === 0) return [];
    const results = await this.deliverPending([...new Set(messages.map((message) => message.target))]);

    // A message that was not sent in this round: an earlier one to the same partner failed, or another sender
    // has it. It may also have been delivered by that other sender just now.
    const missing = messages.filter((message) => !results.some((result) => result.id === message.id));
    const sent = missing.length === 0 ? [] : await prisma.outboxMessage.findMany({
      where: { id: { in: missing.map((message) => message.id) }, sentAt: { not: null } },
      select: { id: true },
    });

    return messages.map((message) => results.find((result) => result.id === message.id) ?? {
      id: message.id,
      target: message.target,
      message_type: message.messageType,
      delivered: sent.some((row) => row.id === message.id),
      error: sent.some((row) => row.id === message.id) ? null : 'an earlier message to this partner is not delivered yet',
      answer: null,
    });
  }

  // Sends every message that was not delivered yet, oldest first; only to the given targets when they are given.
  // When a message to a partner fails, the later messages to that partner wait for the next round, so the order
  // stays the same. A failed message stays unsent and is retried with the same payload.
  async deliverPending(targets?: string[]): Promise<DeliveryResult[]> {
    const pending = await prisma.outboxMessage.findMany({
      where: { sentAt: null, ...(targets ? { target: { in: targets } } : {}) },
      orderBy: { id: 'asc' },
    });

    const results: DeliveryResult[] = [];
    const waiting = new Set<string>(); // partners whose next message has to wait for the next round
    for (const message of pending) {
      if (waiting.has(message.target)) continue;
      // Another sender is busy with this message: leave this partner to that sender for now
      if (!(await this.claim(message.id))) {
        waiting.add(message.target);
        continue;
      }

      const { error, answer } = await postEnvelope(targetUrl(message.target), message.payload);
      await prisma.outboxMessage.update({
        where: { id: message.id },
        data: error === null
          ? { attempts: { increment: 1 }, sentAt: new Date(), lastError: null, claimedUntil: null }
          : { attempts: { increment: 1 }, lastError: error, claimedUntil: null },
      });
      if (error === null) {
        await this.afterDelivery(message);
      } else {
        waiting.add(message.target);
        console.error(`[warehouse] outbox: ${message.messageType} to ${message.target} not delivered (${error}); will retry`);
      }
      results.push({ id: message.id, target: message.target, message_type: message.messageType, delivered: error === null, error, answer });
    }
    return results;
  }

  // Takes the message for this sender in one SQL statement: only when it is still unsent and nobody else holds it.
  // Checking and claiming in one step means the retry timer and a new request can never send the same message
  // at the same moment. Returns false when the message is not ours to send.
  private async claim(id: number): Promise<boolean> {
    const now = new Date();
    const { count } = await prisma.outboxMessage.updateMany({
      where: { id, sentAt: null, OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }] },
      data: { claimedUntil: new Date(now.getTime() + CLAIM_MS) },
    });
    return count === 1;
  }

  // What changes in the warehouse once a message has arrived: a purchase order becomes SENT_TO_SUPPLIER when
  // Hong Kong has accepted it (S3-12), also when that happens on a retry. Only a failure to save is logged.
  private async afterDelivery(message: OutboxRow): Promise<void> {
    if (message.messageType !== 'create_purchase_order') return;
    try {
      const poNumber = (JSON.parse(message.payload) as { data?: { po_number?: string } }).data?.po_number;
      if (!poNumber) return;
      await prisma.replenishmentOrder.updateMany({
        where: { poNumber, status: 'PENDING' },
        data: { status: 'SENT_TO_SUPPLIER' },
      });
    } catch (error) {
      console.error('[warehouse] outbox: could not mark the purchase order as sent:', error);
    }
  }

  // Starts the automatic retry. Messages left over from before a restart are sent straight away,
  // then every intervalMs. Returns a function that stops it (used by the tests).
  startRetrying(intervalMs = RETRY_INTERVAL_MS): () => void {
    this.deliverPending().catch((error) => console.error('[warehouse] outbox retry failed:', error));
    const timer = setInterval(() => {
      this.deliverPending().catch((error) => console.error('[warehouse] outbox retry failed:', error));
    }, intervalMs);
    timer.unref(); // do not keep the process alive just for the retry timer
    return () => clearInterval(timer);
  }
}

export const outboxService = new OutboxService();
