import { createMeta } from './messages.js';

const TIMEOUT_MS = 5000;

export interface EventResult {
  sent: boolean;
  error?: string;
}

export function getControlTowerUrl(): string {
  return (process.env.CONTROLTOWER_URL || 'http://localhost:3006').replace(/\/$/, '');
}

export async function sendControlTowerEvent(
  messageType: string,
  data: Record<string, unknown>,
): Promise<EventResult> {
  try {
    const res = await fetch(`${getControlTowerUrl()}/api/events`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ meta: createMeta(messageType), data }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!res.ok) {
      return { sent: false, error: `Control tower returned ${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Control tower unreachable',
    };
  }
}
