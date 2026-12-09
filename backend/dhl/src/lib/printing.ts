import { createMeta } from './messages.js';

const TIMEOUT_MS = 5000;

export interface PrintingNotifyResult {
  sent: boolean;
  error?: string;
}

export function getPrintingUrl(): string {
  return (process.env.PRINTING_URL || 'http://localhost:3004').replace(/\/$/, '');
}

export async function notifyPrintingBlanksReady(orderNumber: string): Promise<PrintingNotifyResult> {
  try {
    const res = await fetch(`${getPrintingUrl()}/api/print-jobs/blanks-ready`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        meta: createMeta('blanks_ready'),
        data: { order_number: orderNumber },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!res.ok) {
      return { sent: false, error: `Printing returned ${res.status}` };
    }
    return { sent: true };
  } catch (err) {
    return {
      sent: false,
      error: err instanceof Error ? err.message : 'Printing service unreachable',
    };
  }
}
