import { STORAGE_KEYS } from '../shared/constants';
import {
  DEFAULT_FILTER_CONFIG,
  HR_ACTIVITY_LEVELS,
  type CompanyMatchMode,
  type FilterConfig,
  type HrActivityLevel,
  type JdIncludeMode,
  type MissingFieldPolicy,
  type SalaryRangeCompareMode,
} from '../shared/filterTypes';
import type { StorageAdapter } from './storageAdapter';

export function dedupeStringList(items?: readonly string[]): string[] {
  if (!Array.isArray(items)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    if (typeof raw !== 'string') {
      continue;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function parseKeywordInputText(raw: string): string[] {
  return dedupeStringList(raw.split(/[\n,，;；]+/g));
}

function normalizeMissingPolicy(value: unknown): MissingFieldPolicy | undefined {
  return value === 'allow' || value === 'skip' ? value : undefined;
}

function normalizeThreshold(value: unknown): number | null {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value * 100) / 100;
  }
  return null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asPlainObject(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {};
}

export function normalizeFilterConfig(input?: unknown): FilterConfig {
  const root = asPlainObject(input);
  const companyBlacklist = asPlainObject(root.companyBlacklist);
  const titleKeywords = asPlainObject(root.titleKeywords);
  const salary = asPlainObject(root.salary);
  const hrActivity = asPlainObject(root.hrActivity);
  const jdKeywords = asPlainObject(root.jdKeywords);
  const cardBadge = asPlainObject(root.cardBadge);

  const defaultMissingFieldPolicy: MissingFieldPolicy =
    root.defaultMissingFieldPolicy === 'skip' ? 'skip' : 'allow';

  const companyMatchMode: CompanyMatchMode =
    companyBlacklist.matchMode === 'exact' ? 'exact' : 'contains';

  const salaryCompareMode: SalaryRangeCompareMode =
    salary.rangeCompareMode === 'min_gte_min' ? 'min_gte_min' : 'max_gte_min';

  const maxAllowedLevel: HrActivityLevel = HR_ACTIVITY_LEVELS.includes(
    hrActivity.maxAllowedLevel as HrActivityLevel,
  )
    ? (hrActivity.maxAllowedLevel as HrActivityLevel)
    : DEFAULT_FILTER_CONFIG.hrActivity.maxAllowedLevel;

  const jdIncludeMode: JdIncludeMode = jdKeywords.includeMode === 'all' ? 'all' : 'any';

  return {
    schemaVersion: 1,
    enabled: typeof root.enabled === 'boolean' ? root.enabled : DEFAULT_FILTER_CONFIG.enabled,
    defaultMissingFieldPolicy,
    companyBlacklist: {
      enabled:
        typeof companyBlacklist.enabled === 'boolean'
          ? companyBlacklist.enabled
          : DEFAULT_FILTER_CONFIG.companyBlacklist.enabled,
      matchMode: companyMatchMode,
      companies: dedupeStringList(companyBlacklist.companies as readonly string[] | undefined),
      missingFieldPolicy: normalizeMissingPolicy(companyBlacklist.missingFieldPolicy),
    },
    titleKeywords: {
      enabled:
        typeof titleKeywords.enabled === 'boolean'
          ? titleKeywords.enabled
          : DEFAULT_FILTER_CONFIG.titleKeywords.enabled,
      exclude: dedupeStringList(titleKeywords.exclude as readonly string[] | undefined),
      include: dedupeStringList(titleKeywords.include as readonly string[] | undefined),
      missingFieldPolicy: normalizeMissingPolicy(titleKeywords.missingFieldPolicy),
    },
    salary: {
      enabled:
        typeof salary.enabled === 'boolean'
          ? salary.enabled
          : DEFAULT_FILTER_CONFIG.salary.enabled,
      minDailyYuan: normalizeThreshold(salary.minDailyYuan),
      minMonthlyK: normalizeThreshold(salary.minMonthlyK),
      rangeCompareMode: salaryCompareMode,
      missingFieldPolicy: normalizeMissingPolicy(salary.missingFieldPolicy),
    },
    hrActivity: {
      enabled:
        typeof hrActivity.enabled === 'boolean'
          ? hrActivity.enabled
          : DEFAULT_FILTER_CONFIG.hrActivity.enabled,
      maxAllowedLevel,
      missingFieldPolicy: normalizeMissingPolicy(hrActivity.missingFieldPolicy),
    },
    jdKeywords: {
      enabled:
        typeof jdKeywords.enabled === 'boolean'
          ? jdKeywords.enabled
          : DEFAULT_FILTER_CONFIG.jdKeywords.enabled,
      exclude: dedupeStringList(jdKeywords.exclude as readonly string[] | undefined),
      include: dedupeStringList(jdKeywords.include as readonly string[] | undefined),
      includeMode: jdIncludeMode,
      missingFieldPolicy: normalizeMissingPolicy(jdKeywords.missingFieldPolicy),
    },
    cardBadge: {
      enabled:
        typeof cardBadge.enabled === 'boolean'
          ? cardBadge.enabled
          : DEFAULT_FILTER_CONFIG.cardBadge.enabled,
    },
  };
}

export function mergeFilterConfigs(base: FilterConfig, incoming: FilterConfig): FilterConfig {
  const safeBase = normalizeFilterConfig(base);
  const safeIn = normalizeFilterConfig(incoming);

  return {
    schemaVersion: 1,
    enabled: safeIn.enabled || safeBase.enabled,
    defaultMissingFieldPolicy: safeIn.defaultMissingFieldPolicy,
    companyBlacklist: {
      enabled: safeIn.companyBlacklist.enabled || safeBase.companyBlacklist.enabled,
      matchMode: safeIn.companyBlacklist.matchMode,
      companies: dedupeStringList([
        ...safeBase.companyBlacklist.companies,
        ...safeIn.companyBlacklist.companies,
      ]),
      missingFieldPolicy:
        safeIn.companyBlacklist.missingFieldPolicy ?? safeBase.companyBlacklist.missingFieldPolicy,
    },
    titleKeywords: {
      enabled: safeIn.titleKeywords.enabled || safeBase.titleKeywords.enabled,
      exclude: dedupeStringList([
        ...safeBase.titleKeywords.exclude,
        ...safeIn.titleKeywords.exclude,
      ]),
      include: dedupeStringList([
        ...safeBase.titleKeywords.include,
        ...safeIn.titleKeywords.include,
      ]),
      missingFieldPolicy:
        safeIn.titleKeywords.missingFieldPolicy ?? safeBase.titleKeywords.missingFieldPolicy,
    },
    salary: {
      enabled: safeIn.salary.enabled || safeBase.salary.enabled,
      minDailyYuan: safeIn.salary.minDailyYuan ?? safeBase.salary.minDailyYuan,
      minMonthlyK: safeIn.salary.minMonthlyK ?? safeBase.salary.minMonthlyK,
      rangeCompareMode: safeIn.salary.rangeCompareMode,
      missingFieldPolicy: safeIn.salary.missingFieldPolicy ?? safeBase.salary.missingFieldPolicy,
    },
    hrActivity: {
      enabled: safeIn.hrActivity.enabled || safeBase.hrActivity.enabled,
      maxAllowedLevel: safeIn.hrActivity.maxAllowedLevel,
      missingFieldPolicy:
        safeIn.hrActivity.missingFieldPolicy ?? safeBase.hrActivity.missingFieldPolicy,
    },
    jdKeywords: {
      enabled: safeIn.jdKeywords.enabled || safeBase.jdKeywords.enabled,
      exclude: dedupeStringList([...safeBase.jdKeywords.exclude, ...safeIn.jdKeywords.exclude]),
      include: dedupeStringList([...safeBase.jdKeywords.include, ...safeIn.jdKeywords.include]),
      includeMode: safeIn.jdKeywords.includeMode,
      missingFieldPolicy:
        safeIn.jdKeywords.missingFieldPolicy ?? safeBase.jdKeywords.missingFieldPolicy,
    },
    cardBadge: {
      enabled: safeIn.cardBadge.enabled,
    },
  };
}

export class FilterConfigRepo {
  constructor(private readonly storage: StorageAdapter) {}

  async load(): Promise<FilterConfig> {
    const raw = await this.storage.get<Partial<FilterConfig>>(STORAGE_KEYS.FILTER_CONFIG);
    return normalizeFilterConfig(raw);
  }

  async replace(config: FilterConfig): Promise<FilterConfig> {
    const next = normalizeFilterConfig(config);
    await this.storage.set(STORAGE_KEYS.FILTER_CONFIG, next);
    return next;
  }

  async save(patch: Partial<FilterConfig>): Promise<FilterConfig> {
    const current = await this.load();
    const merged: Partial<FilterConfig> = {
      ...current,
      ...patch,
      companyBlacklist: patch.companyBlacklist
        ? { ...current.companyBlacklist, ...patch.companyBlacklist }
        : current.companyBlacklist,
      titleKeywords: patch.titleKeywords
        ? { ...current.titleKeywords, ...patch.titleKeywords }
        : current.titleKeywords,
      salary: patch.salary ? { ...current.salary, ...patch.salary } : current.salary,
      hrActivity: patch.hrActivity
        ? { ...current.hrActivity, ...patch.hrActivity }
        : current.hrActivity,
      jdKeywords: patch.jdKeywords
        ? { ...current.jdKeywords, ...patch.jdKeywords }
        : current.jdKeywords,
      cardBadge: patch.cardBadge ? { ...current.cardBadge, ...patch.cardBadge } : current.cardBadge,
    };
    const next = normalizeFilterConfig(merged);
    await this.storage.set(STORAGE_KEYS.FILTER_CONFIG, next);
    return next;
  }

  async reset(): Promise<FilterConfig> {
    const next = normalizeFilterConfig(DEFAULT_FILTER_CONFIG);
    await this.storage.set(STORAGE_KEYS.FILTER_CONFIG, next);
    return next;
  }
}
