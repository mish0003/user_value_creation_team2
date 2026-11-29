import { randomUUID } from 'node:crypto';

// The "meta" part of every message (contracts.md, section 2)
export function createMeta(messageType: string) {
  return {
    message_id: randomUUID(),
    message_type: messageType,
    source: 'hongkong',
    sent_at: new Date().toISOString(),
    version: 1,
  };
}
