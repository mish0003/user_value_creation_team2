import { prisma } from '../lib/prisma.js';
import { getControlTowerUrl, getPrintingUrl } from '../lib/partners.js';
import { PARTNER_TIMEOUT_MS, postEnvelope } from './partnerClients.js';

// Every 10 seconds, messages that could not be delivered yet are sent again
export const RETRY_INTERVAL_MS = 10_000;

// How long a sender may hold a message (US-WS-15). Longer than one send can take, so a claim only runs out
// when the process that holds it has stopped; then another sender picks the message up again.
export const CLAIM_MS = PARTNER_TIMEOUT_MS + 25_000;

// Where each outbox target receives its messages (contracts.md, sections 5.2 and 5.5)
export function targetUrl(target: string): string {
  switch (target) {
    case 'controltower':
      return `${getControlTowerUrl()}/events`;
    case 'printing':
      return `${getPrintingUrl()}/print-jobs`;
    default:
      throw new Error(`Unknown outbox target ${target}`);
  }
}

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

export class OutboxService {
  // Sends messages and records the result. A failed message stays unsent and is retried later,
  // with the same payload and so the same meta.message_id (contracts.md, section 2).
  // A message that was delivered meanwhile, or that another sender is sending right now, is skipped (US-WS-15).
  async deliver(messages: OutboxRow[]): Promise<DeliveryResult[]> {
    const results: DeliveryResult[] = [];

    for (const message of messages) {
      if (!(await this.claim(message.id))) continue;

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
      results.push({ target: message.target, message_type: message.messageType, delivered: error === null, error });
    }

    return results;
  }

  // Takes the message for this sender in one SQL statement: only when it is still unsent and nobody else holds it.
  // Checking and claiming in one step means the retry timer, a new order or a second web shop process
  // can never send the same message at the same moment. Returns false when the message is not ours to send.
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
    this.deliverPending().catch((error) => console.error('Outbox retry failed:', error));
    const timer = setInterval(() => {
      this.deliverPending().catch((error) => console.error('Outbox retry failed:', error));
    }, intervalMs);
    timer.unref(); // do not keep the process alive just for the retry timer
    return () => clearInterval(timer);
  }
}

export const outboxService = new OutboxService();
