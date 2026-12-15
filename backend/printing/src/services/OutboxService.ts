import { prisma } from '../lib/prisma.js';
import { createMeta } from '../lib/messages.js';
import { getControlTowerUrl } from '../lib/partners.js';
import { PARTNER_TIMEOUT_MS, postEnvelope } from './partnerClients.js';

// #288: the outbox, copied from the web shop (client feedback 14 Dec: "copy the outbox + retry pattern").
// Every message to the control tower is saved first and sent afterwards. When the control tower is down,
// the message stays in the outbox and is sent again later, so the control tower never gets out of sync.

// Every 10 seconds, messages that could not be delivered yet are sent again
export const RETRY_INTERVAL_MS = 10_000;

// How long a sender may hold a message. Longer than one send can take, so a claim only runs out
// when the service stopped while sending; then the message is free to be sent again.
export const CLAIM_MS = PARTNER_TIMEOUT_MS + 25_000;

// Where each outbox target receives its messages. Printing only sends events to the control tower (contracts.md, section 6).
export function targetUrl(target: string): string {
  if (target === 'controltower') {
    return `${getControlTowerUrl()}/events`;
  }
  throw new Error(`Unknown outbox target ${target}`);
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

export class OutboxService {
  // Saves one event for the control tower, with its meta (and so its message_id) made once, right now.
  // Every retry later sends exactly this text, so the control tower can see it is the same message.
  // The new message is claimed at once for the caller, who sends it with deliverNow() right after the commit.
  // So the retry timer cannot take it first (review #289). If the service stops before that,
  // the claim runs out and the timer sends the message.
  async save(messageType: string, data: object, database: OutboxDatabase = prisma): Promise<OutboxRow> {
    const payload = JSON.stringify({ meta: createMeta(messageType), data });
    return database.outboxMessage.create({
      data: { target: 'controltower', messageType, payload, claimedUntil: new Date(Date.now() + CLAIM_MS) },
    });
  }

  // Sends one message that was just saved (and so is already claimed by the caller).
  // Returns true when the control tower has it now; false = it stays in the outbox and is sent again later.
  async deliverNow(message: OutboxRow): Promise<boolean> {
    return this.send(message);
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
