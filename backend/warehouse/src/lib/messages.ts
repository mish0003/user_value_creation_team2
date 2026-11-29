import { randomUUID } from 'node:crypto';

// Every message between services has a "meta" section (contracts.md, section 2).
// This function builds it, so every response uses exactly the same format.
export function createMeta(messageType: string) {
  return {
    message_id: randomUUID(), // unique per message
    message_type: messageType,
    source: 'warehouse', // our Docker Compose service name
    sent_at: new Date().toISOString(),
    version: 1,
  };
}
