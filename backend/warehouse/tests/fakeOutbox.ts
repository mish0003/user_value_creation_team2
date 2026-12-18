import type { Mock } from 'vitest';
import type { DeliveryResult, OutboxRow } from '../src/services/OutboxService.js';

// Helpers for service tests with a fake outbox (S3-13): the service saves its messages with
// tx.outboxMessage.create and sends them with outboxService.deliver; the tests check what was saved.

// tx.outboxMessage.create: returns the saved row with a new id, like Prisma
export function savesOutboxRows() {
  let nextId = 0;
  return async ({ data }: { data: Omit<OutboxRow, 'id'> }) => ({ id: ++nextId, ...data });
}

// outboxService.deliver: every message arrives; DHL answers with its shipment id
export function deliversAll(answers: Record<string, unknown> = { dhl: { shipment_id: 'SHP-000312' } }) {
  return async (messages: OutboxRow[]): Promise<DeliveryResult[]> => messages.map((message) => ({
    id: message.id, target: message.target, message_type: message.messageType,
    delivered: true, error: null, answer: answers[message.target] ?? null,
  }));
}

// outboxService.deliver: the messages to this target (or to every target) do not arrive and stay in the outbox
export function failsFor(error: string, target?: string) {
  const ok = deliversAll();
  return async (messages: OutboxRow[]): Promise<DeliveryResult[]> => (await ok(messages)).map((result) =>
    target === undefined || result.target === target ? { ...result, delivered: false, error, answer: null } : result);
}

// The "data" of every saved message of this type, in the order they were saved
export function savedData(create: Mock, messageType: string): unknown[] {
  return create.mock.calls
    .map(([arg]) => arg.data as Omit<OutboxRow, 'id'>)
    .filter((row) => row.messageType === messageType)
    .map((row) => JSON.parse(row.payload).data);
}
