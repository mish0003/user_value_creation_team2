import { describe, it, expect, vi } from 'vitest';

// Fake database with the rows of the status table, so the test needs no SQLite
const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('../src/lib/prisma.js', () => ({ prisma: { printJobStatus: { findMany } } }));
// OutboxService reads PARTNER_TIMEOUT_MS when it loads, so the fake must have it (#289)
vi.mock('../src/services/partnerClients.js', () => ({ PARTNER_TIMEOUT_MS: 5000 }));

import { PrintJobService } from '../src/services/PrintJobService.js';

// #280: the page shows the readable status names from the status table
describe('getStatusLabels', () => {
  it('turns the rows of the status table into { code: label }', async () => {
    findMany.mockResolvedValue([
      { code: 'ready_to_print', label: 'Ready to print', sortOrder: 2 },
      { code: 'machine_breakdown', label: 'Machine breakdown', sortOrder: 5 },
    ]);

    const labels = await new PrintJobService().getStatusLabels();

    expect(labels).toEqual({ ready_to_print: 'Ready to print', machine_breakdown: 'Machine breakdown' });
  });
});
