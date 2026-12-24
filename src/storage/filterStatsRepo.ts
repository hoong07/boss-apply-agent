import { STORAGE_KEYS } from '../shared/constants';
import type { FilterStats } from '../shared/filterTypes';
import type { StorageAdapter } from './storageAdapter';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createEmptyFilterStats(now: number = Date.now()): FilterStats {
  return {
    cardFilteredCount: 0,
    detailFilteredCount: 0,
    hitsByRule: {},
    updatedAt: now,
  };
}

export function normalizeFilterStats(raw: unknown): FilterStats {
  if (!isPlainObject(raw)) {
    return createEmptyFilterStats();
  }

  const hitsByRule: Record<string, number> = {};
  if (isPlainObject(raw.hitsByRule)) {
    for (const [key, value] of Object.entries(raw.hitsByRule)) {
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
        hitsByRule[key] = Math.floor(value);
      }
    }
  }

  return {
    cardFilteredCount:
      typeof raw.cardFilteredCount === 'number' &&
      Number.isFinite(raw.cardFilteredCount) &&
      raw.cardFilteredCount >= 0
        ? Math.floor(raw.cardFilteredCount)
        : 0,
    detailFilteredCount:
      typeof raw.detailFilteredCount === 'number' &&
      Number.isFinite(raw.detailFilteredCount) &&
      raw.detailFilteredCount >= 0
        ? Math.floor(raw.detailFilteredCount)
        : 0,
    hitsByRule,
    updatedAt:
      typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
        ? raw.updatedAt
        : Date.now(),
  };
}

export class FilterStatsRepo {
  constructor(private readonly storage: StorageAdapter) {}

  async load(): Promise<FilterStats> {
    const raw = await this.storage.get<unknown>(STORAGE_KEYS.FILTER_STATS);
    return normalizeFilterStats(raw);
  }

  async save(stats: FilterStats): Promise<void> {
    const normalized = normalizeFilterStats(stats);
    await this.storage.set(STORAGE_KEYS.FILTER_STATS, normalized);
  }

  async clear(): Promise<void> {
    await this.storage.remove(STORAGE_KEYS.FILTER_STATS);
  }
}
