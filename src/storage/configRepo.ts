import {
  DEFAULT_APPLY_CONFIG,
  MAX_APPLY_COUNT,
  MAX_CONSECUTIVE_FAILURES,
  MAX_DEDUPE_EXPIRE_DAYS,
  MAX_DELAY_CEILING_MS,
  MIN_APPLY_COUNT,
  MIN_CONSECUTIVE_FAILURES,
  MIN_DEDUPE_EXPIRE_DAYS,
  MIN_DELAY_FLOOR_MS,
  STORAGE_KEYS,
} from '../shared/constants';
import type { ApplyConfig } from '../shared/types';
import type { StorageAdapter } from './storageAdapter';

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function normalizeApplyConfig(input?: Partial<ApplyConfig>): ApplyConfig {
  const minDelayMs = clampInt(
    input?.minDelayMs,
    DEFAULT_APPLY_CONFIG.minDelayMs,
    MIN_DELAY_FLOOR_MS,
    MAX_DELAY_CEILING_MS,
  );
  const rawMaxDelay = clampInt(
    input?.maxDelayMs,
    DEFAULT_APPLY_CONFIG.maxDelayMs,
    MIN_DELAY_FLOOR_MS,
    MAX_DELAY_CEILING_MS,
  );
  const maxDelayMs = Math.max(minDelayMs, rawMaxDelay);

  return {
    maxApplyCount: clampInt(
      input?.maxApplyCount,
      DEFAULT_APPLY_CONFIG.maxApplyCount,
      MIN_APPLY_COUNT,
      MAX_APPLY_COUNT,
    ),
    minDelayMs,
    maxDelayMs,
    dryRun: typeof input?.dryRun === 'boolean' ? input.dryRun : DEFAULT_APPLY_CONFIG.dryRun,
    dedupeExpireDays: clampInt(
      input?.dedupeExpireDays,
      DEFAULT_APPLY_CONFIG.dedupeExpireDays,
      MIN_DEDUPE_EXPIRE_DAYS,
      MAX_DEDUPE_EXPIRE_DAYS,
    ),
    maxConsecutiveFailures: clampInt(
      input?.maxConsecutiveFailures,
      DEFAULT_APPLY_CONFIG.maxConsecutiveFailures,
      MIN_CONSECUTIVE_FAILURES,
      MAX_CONSECUTIVE_FAILURES,
    ),
  };
}

export class ConfigRepo {
  constructor(private readonly storage: StorageAdapter) {}

  async load(): Promise<ApplyConfig> {
    const raw = await this.storage.get<Partial<ApplyConfig>>(STORAGE_KEYS.CONFIG);
    return normalizeApplyConfig(raw);
  }

  async save(patch: Partial<ApplyConfig>): Promise<ApplyConfig> {
    const current = await this.load();
    const next = normalizeApplyConfig({ ...current, ...patch });
    await this.storage.set(STORAGE_KEYS.CONFIG, next);
    return next;
  }
}
