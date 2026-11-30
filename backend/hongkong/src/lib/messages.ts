import { randomUUID } from 'node:crypto';

// The "meta" part of every message (contracts.md, section 2).
// A message that is sent again after a failure keeps its original message_id, so it can be passed in.
export function createMeta(messageType: string, messageId: string = randomUUID()) {
  return {
    message_id: messageId,
    message_type: messageType,
    source: 'hongkong',
    sent_at: new Date().toISOString(),
    version: 1,
  };
}
