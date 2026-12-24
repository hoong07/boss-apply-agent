import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTER_CONFIG } from '../src/shared/filterTypes';
import { normalizeFilterConfig } from '../src/storage/filterConfigRepo';
import { normalizeFilterStats } from '../src/storage/filterStatsRepo';

describe('storage normalization guards', () => {
  it('normalizeFilterConfig safely handles undefined, null, primitives, arrays, and partial/malformed objects', () => {
    for (const input of [undefined, null, 'bad', 123, true, []]) {
      const normalized = normalizeFilterConfig(input);
      expect(normalized).toEqual(DEFAULT_FILTER_CONFIG);
      expect(normalized.companyBlacklist.companies).toEqual([]);
    }

    const partial = normalizeFilterConfig({ enabled: true });
    expect(partial.enabled).toBe(true);
    expect(partial.companyBlacklist).toEqual(DEFAULT_FILTER_CONFIG.companyBlacklist);
    expect(partial.titleKeywords).toEqual(DEFAULT_FILTER_CONFIG.titleKeywords);
    expect(partial.salary).toEqual(DEFAULT_FILTER_CONFIG.salary);
    expect(partial.hrActivity).toEqual(DEFAULT_FILTER_CONFIG.hrActivity);
    expect(partial.jdKeywords).toEqual(DEFAULT_FILTER_CONFIG.jdKeywords);
    expect(partial.cardBadge).toEqual(DEFAULT_FILTER_CONFIG.cardBadge);

    const malformed = normalizeFilterConfig({
      companyBlacklist: { companies: [1, null, 'A', ' a ', ''] },
      titleKeywords: 'oops',
      salary: { minDailyYuan: -5, minMonthlyK: 'NaN' },
      hrActivity: null,
      jdKeywords: [],
    });
    expect(malformed.companyBlacklist.companies).toEqual(['A']);
    expect(malformed.titleKeywords).toEqual(DEFAULT_FILTER_CONFIG.titleKeywords);
    expect(malformed.salary.minDailyYuan).toBeNull();
    expect(malformed.salary.minMonthlyK).toBeNull();
    expect(malformed.hrActivity).toEqual(DEFAULT_FILTER_CONFIG.hrActivity);
    expect(malformed.jdKeywords).toEqual(DEFAULT_FILTER_CONFIG.jdKeywords);
  });

  it('normalizeFilterStats safely handles undefined, null, empty, array, and non-finite hitsByRule', () => {
    for (const input of [undefined, null, 'bad', [], {}, { hitsByRule: null }, { hitsByRule: [] }]) {
      const normalized = normalizeFilterStats(input);
      expect(normalized.cardFilteredCount).toBe(0);
      expect(normalized.detailFilteredCount).toBe(0);
      expect(normalized.hitsByRule).toEqual({});
      expect(Number.isFinite(normalized.updatedAt)).toBe(true);
    }

    const mixed = normalizeFilterStats({
      cardFilteredCount: 3.9,
      detailFilteredCount: -2,
      hitsByRule: {
        company_blacklist: 2,
        hr_activity: Number.NaN,
        salary_threshold: Infinity,
        bad_str: '5',
        neg: -1,
      },
      updatedAt: 1700000000000,
    });
    expect(mixed).toEqual({
      cardFilteredCount: 3,
      detailFilteredCount: 0,
      hitsByRule: { company_blacklist: 2 },
      updatedAt: 1700000000000,
    });
  });
});
