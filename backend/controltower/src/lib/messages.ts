import { randomUUID } from 'node:crypto';

export function createMeta(messageType: string) {
  return {
    message_id: randomUUID(),
    message_type: messageType,
    source: 'controltower',
    sent_at: new Date().toISOString(),
    version: 1,
  };
}
