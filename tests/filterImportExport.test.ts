import { describe, expect, it } from 'vitest';
import { DEFAULT_FILTER_CONFIG, type FilterConfig } from '../src/shared/filterTypes';
import { normalizeFilterConfig } from '../src/storage/filterConfigRepo';
import {
  exportFilterConfig,
  importFilterConfig,
  serializeFilterConfig,
} from '../src/storage/filterImportExport';

describe('filterImportExport', () => {
  it('exports valid envelope format with schemaVersion=1 and ISO timestamp', () => {
    const fixedDate = new Date('2026-12-24T04:00:00.000Z');
    const env = exportFilterConfig(
      normalizeFilterConfig({
        ...DEFAULT_FILTER_CONFIG,
        enabled: true,
        companyBlacklist: { enabled: true, matchMode: 'contains', companies: ['外包A'] },
      }),
      fixedDate,
    );

    expect(env.app).toBe('boss-apply-agent');
    expect(env.schemaVersion).toBe(1);
    expect(env.exportedAt).toBe('2026-12-24T04:00:00.000Z');
    expect(env.filterConfig.companyBlacklist.companies).toEqual(['外包A']);
  });

  it('supports overwrite and merge-dedupe import modes', () => {
    const current: FilterConfig = normalizeFilterConfig({
      enabled: true,
      companyBlacklist: { enabled: true, matchMode: 'contains', companies: ['公司A', '公司B'] },
      titleKeywords: { enabled: true, exclude: ['外包'], include: ['React'] },
    });

    const incomingJson = serializeFilterConfig(
      normalizeFilterConfig({
        enabled: false,
        companyBlacklist: { enabled: true, matchMode: 'exact', companies: ['公司b', '公司C'] },
        titleKeywords: { enabled: true, exclude: ['驻场', '外包'], include: ['TypeScript'] },
      }),
    );

    const overwrite = importFilterConfig(incomingJson, 'overwrite', current);
    expect(overwrite.ok).toBe(true);
    if (overwrite.ok) {
      expect(overwrite.config.companyBlacklist.companies).toEqual(['公司b', '公司C']);
      expect(overwrite.config.companyBlacklist.matchMode).toBe('exact');
      expect(overwrite.config.titleKeywords.include).toEqual(['TypeScript']);
    }

    const merged = importFilterConfig(incomingJson, 'merge', current);
    expect(merged.ok).toBe(true);
    if (merged.ok) {
      expect(merged.config.companyBlacklist.companies).toEqual(['公司A', '公司B', '公司C']);
      expect(merged.config.titleKeywords.exclude).toEqual(['外包', '驻场']);
      expect(merged.config.titleKeywords.include).toEqual(['React', 'TypeScript']);
      expect(merged.config.enabled).toBe(true);
    }
  });

  it('rejects invalid JSON, unsupported schemaVersion, and malformed field types', () => {
    const badJson = importFilterConfig('{not-json', 'overwrite', DEFAULT_FILTER_CONFIG);
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) {
      expect(badJson.errors[0]).toContain('JSON');
    }

    const badVersion = importFilterConfig(
      JSON.stringify({ app: 'boss-apply-agent', schemaVersion: 99, filterConfig: DEFAULT_FILTER_CONFIG }),
      'overwrite',
      DEFAULT_FILTER_CONFIG,
    );
    expect(badVersion.ok).toBe(false);
    if (!badVersion.ok) {
      expect(badVersion.errors.some((e) => e.includes('schemaVersion'))).toBe(true);
    }

    const badFields = importFilterConfig(
      JSON.stringify({
        app: 'boss-apply-agent',
        schemaVersion: 1,
        filterConfig: {
          ...DEFAULT_FILTER_CONFIG,
          enabled: 'yes',
          salary: {
            ...DEFAULT_FILTER_CONFIG.salary,
            minDailyYuan: -100,
          },
          hrActivity: {
            ...DEFAULT_FILTER_CONFIG.hrActivity,
            maxAllowedLevel: 'invalid_level',
          },
        },
      }),
      'overwrite',
      DEFAULT_FILTER_CONFIG,
    );
    expect(badFields.ok).toBe(false);
    if (!badFields.ok) {
      expect(badFields.errors.length).toBeGreaterThanOrEqual(3);
    }
  });
});
