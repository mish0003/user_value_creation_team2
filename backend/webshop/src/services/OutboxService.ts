import { prisma } from '../lib/prisma.js';
import { getControlTowerUrl, getPrintingUrl } from '../lib/partners.js';
import { postEnvelope } from './partnerClients.js';

// Every 10 seconds, messages that could not be delivered yet are sent again
export const RETRY_INTERVAL_MS = 10_000;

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
  // Messages being sent right now, so the retry timer and a new order never send the same message at once
  private inFlight = new Set<number>();

  // Sends messages and records the result. A failed message stays unsent and is retried later,
  // with the same payload and so the same meta.message_id (contracts.md, section 2).
  async deliver(messages: OutboxRow[]): Promise<DeliveryResult[]> {
    const results: DeliveryResult[] = [];

    for (const message of messages) {
      if (this.inFlight.has(message.id)) continue;
      this.inFlight.add(message.id);
      try {
        const error = await postEnvelope(targetUrl(message.target), message.payload);
        await prisma.outboxMessage.update({
          where: { id: message.id },
          data: error === null
            ? { attempts: { increment: 1 }, sentAt: new Date(), lastError: null }
            : { attempts: { increment: 1 }, lastError: error },
        });
        if (error !== null) {
          console.error(`Outbox: ${message.messageType} to ${message.target} not delivered (${error}); will retry`);
        }
        results.push({ target: message.target, message_type: message.messageType, delivered: error === null, error });
      } finally {
        this.inFlight.delete(message.id);
      }
    }

    return results;
  }

  // Sends every message that was not delivered yet, oldest first
  async deliverPending(): Promise<DeliveryResult[]> {
    const pending = await prisma.outboxMessage.findMany({
      where: { sentAt: null },
      orderBy: { id: 'asc' },
    });
    return this.deliver(pending);
  }

  // Starts the automatic retry. Returns a function that stops it (used by the tests).
  startRetrying(intervalMs = RETRY_INTERVAL_MS): () => void {
    const timer = setInterval(() => {
      this.deliverPending().catch((error) => console.error('Outbox retry failed:', error));
    }, intervalMs);
    timer.unref(); // do not keep the process alive just for the retry timer
    return () => clearInterval(timer);
  }
}

export const outboxService = new OutboxService();
