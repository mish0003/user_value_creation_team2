import { prisma } from '../lib/prisma.js';
import { createMeta } from '../lib/messages.js';
import { getControlTowerUrl } from '../lib/controlTower.js';
import { getPrintingUrl } from '../lib/printing.js';

export const RETRY_INTERVAL_MS = 10_000;
export const PARTNER_TIMEOUT_MS = 5_000;
export const CLAIM_MS = PARTNER_TIMEOUT_MS + 25_000;

export type OutboxTarget = 'controltower' | 'printing';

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

type OutboxDatabase = Pick<typeof prisma, 'outboxMessage'>;

interface PartnerAnswer {
  error?: { message?: string };
}

export function targetUrl(target: string): string {
  switch (target) {
    case 'controltower':
      return `${getControlTowerUrl()}/api/events`;
    case 'printing':
      return `${getPrintingUrl()}/api/print-jobs/blanks-ready`;
    default:
      throw new Error(`Unknown outbox target: ${target}`);
  }
}

// Sends one saved JSON envelope to a partner. Returns null on success or 409 (already processed).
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
  // Saves an event with its meta.message_id generated once and claims it for immediate delivery.
  async save(
    target: OutboxTarget,
    messageType: string,
    data: Record<string, unknown>,
    db: OutboxDatabase = prisma,
  ): Promise<OutboxRow> {
    const payload = JSON.stringify({ meta: createMeta(messageType), data });
    return db.outboxMessage.create({
      data: {
        target,
        messageType,
        payload,
        claimedUntil: new Date(Date.now() + CLAIM_MS),
      },
    });
  }

  // Sends messages that were just saved and already claimed by this caller.
  async deliverNow(messages: OutboxRow[]): Promise<DeliveryResult[]> {
    const results: DeliveryResult[] = [];
    for (const message of messages) {
      results.push(await this.send(message));
    }
    return results;
  }

  async deliver(messages: OutboxRow[]): Promise<DeliveryResult[]> {
    const results: DeliveryResult[] = [];

    for (const message of messages) {
      if (!(await this.claim(message.id))) continue;
      results.push(await this.send(message));
    }

    return results;
  }

  private async send(message: OutboxRow): Promise<DeliveryResult> {
    const error = await postEnvelope(targetUrl(message.target), message.payload);
    await prisma.outboxMessage.update({
      where: { id: message.id },
      data:
        error === null
          ? { attempts: { increment: 1 }, sentAt: new Date(), lastError: null, claimedUntil: null }
          : { attempts: { increment: 1 }, lastError: error, claimedUntil: null },
    });

    if (error !== null) {
      console.error(`Outbox: ${message.messageType} to ${message.target} failed (${error}), will retry`);
    }

    return {
      target: message.target,
      message_type: message.messageType,
      delivered: error === null,
      error,
    };
  }

  // Claims the row atomically so the retry timer and a route call cannot send it at the same time.
  private async claim(id: number): Promise<boolean> {
    const now = new Date();
    const { count } = await prisma.outboxMessage.updateMany({
      where: {
        id,
        sentAt: null,
        OR: [{ claimedUntil: null }, { claimedUntil: { lt: now } }],
      },
      data: { claimedUntil: new Date(now.getTime() + CLAIM_MS) },
    });
    return count === 1;
  }

  async deliverPending(): Promise<DeliveryResult[]> {
    const pending = await prisma.outboxMessage.findMany({
      where: { sentAt: null },
      orderBy: { id: 'asc' },
    });
    return this.deliver(pending);
  }

  startRetrying(intervalMs = RETRY_INTERVAL_MS): () => void {
    this.deliverPending().catch((err) => console.error('Outbox retry failed:', err));
    const timer = setInterval(() => {
      this.deliverPending().catch((err) => console.error('Outbox retry failed:', err));
    }, intervalMs);
    timer.unref();
    return () => clearInterval(timer);
  }
}

export const outboxService = new OutboxService();
