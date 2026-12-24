import { STORAGE_KEYS } from '../shared/constants';
import type { FilterStats } from '../shared/filterTypes';
import type { StorageAdapter } from './storageAdapter';

export function createEmptyFilterStats(now: number = Date.now()): FilterStats {
  return {
    cardFilteredCount: 0,
    detailFilteredCount: 0,
    hitsByRule: {},
    updatedAt: now,
  };
}

export class FilterStatsRepo {
  constructor(private readonly storage: StorageAdapter) {}

  async load(): Promise<FilterStats> {
    const raw = await this.storage.get<Partial<FilterStats>>(STORAGE_KEYS.FILTER_STATS);
    if (!raw || typeof raw !== 'object') {
      return createEmptyFilterStats();
    }
    return {
      cardFilteredCount:
        typeof raw.cardFilteredCount === 'number' && Number.isFinite(raw.cardFilteredCount)
          ? raw.cardFilteredCount
          : 0,
      detailFilteredCount:
        typeof raw.detailFilteredCount === 'number' && Number.isFinite(raw.detailFilteredCount)
          ? raw.detailFilteredCount
          : 0,
      hitsByRule:
        raw.hitsByRule && typeof raw.hitsByRule === 'object' ? { ...raw.hitsByRule } : {},
      updatedAt:
        typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
          ? raw.updatedAt
          : Date.now(),
    };
  }

  async save(stats: FilterStats): Promise<void> {
    await this.storage.set(STORAGE_KEYS.FILTER_STATS, {
      cardFilteredCount: stats.cardFilteredCount,
      detailFilteredCount: stats.detailFilteredCount,
      hitsByRule: { ...stats.hitsByRule },
      updatedAt: stats.updatedAt,
    });
  }

  async clear(): Promise<void> {
    await this.storage.remove(STORAGE_KEYS.FILTER_STATS);
  }
}
