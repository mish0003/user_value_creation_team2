import { beforeEach, describe, expect, it, vi } from 'vitest';

const { db } = vi.hoisted(() => ({
  db: { setting: { findUnique: vi.fn(), upsert: vi.fn() } },
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
import { SettingsService } from '../src/services/SettingsService.js';

const service = new SettingsService();
const CHANGED_AT = new Date('2026-12-08T10:00:00Z');

beforeEach(() => {
  vi.resetAllMocks();
});

describe('SettingsService (US-HK-08)', () => {
  it('uses the default of 21 days (3 weeks) when there is no settings row', async () => {
    db.setting.findUnique.mockResolvedValue(null);
    expect(await service.getLeadTime()).toEqual({ leadTimeDays: 21, updatedAt: null });
  });

  it('reads the lead time from the settings row', async () => {
    db.setting.findUnique.mockResolvedValue({ id: 1, leadTimeDays: 14, updatedAt: CHANGED_AT });
    expect(await service.getLeadTime()).toEqual({ leadTimeDays: 14, updatedAt: CHANGED_AT });
    expect(db.setting.findUnique).toHaveBeenCalledWith({ where: { id: 1 } });
  });

  it('saves the lead time in the one settings row, also when it does not exist yet', async () => {
    db.setting.upsert.mockResolvedValue({ id: 1, leadTimeDays: 14, updatedAt: CHANGED_AT });

    expect(await service.setLeadTime(14)).toEqual({ leadTimeDays: 14, updatedAt: CHANGED_AT });
    expect(db.setting.upsert).toHaveBeenCalledWith({
      where: { id: 1 },
      update: { leadTimeDays: 14 },
      create: { id: 1, leadTimeDays: 14 },
    });
  });
});
