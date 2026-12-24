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

export function normalizeFilterConfig(input?: Partial<FilterConfig>): FilterConfig {
  const defaultMissingFieldPolicy: MissingFieldPolicy =
    input?.defaultMissingFieldPolicy === 'skip' ? 'skip' : 'allow';

  const companyMatchMode: CompanyMatchMode =
    input?.companyBlacklist?.matchMode === 'exact' ? 'exact' : 'contains';

  const salaryCompareMode: SalaryRangeCompareMode =
    input?.salary?.rangeCompareMode === 'min_gte_min' ? 'min_gte_min' : 'max_gte_min';

  const maxAllowedLevel: HrActivityLevel = HR_ACTIVITY_LEVELS.includes(
    input?.hrActivity?.maxAllowedLevel as HrActivityLevel,
  )
    ? (input!.hrActivity!.maxAllowedLevel as HrActivityLevel)
    : DEFAULT_FILTER_CONFIG.hrActivity.maxAllowedLevel;

  const jdIncludeMode: JdIncludeMode =
    input?.jdKeywords?.includeMode === 'all' ? 'all' : 'any';

  return {
    schemaVersion: 1,
    enabled: typeof input?.enabled === 'boolean' ? input.enabled : DEFAULT_FILTER_CONFIG.enabled,
    defaultMissingFieldPolicy,
    companyBlacklist: {
      enabled:
        typeof input?.companyBlacklist?.enabled === 'boolean'
          ? input.companyBlacklist.enabled
          : DEFAULT_FILTER_CONFIG.companyBlacklist.enabled,
      matchMode: companyMatchMode,
      companies: dedupeStringList(input?.companyBlacklist?.companies),
      missingFieldPolicy: normalizeMissingPolicy(input?.companyBlacklist?.missingFieldPolicy),
    },
    titleKeywords: {
      enabled:
        typeof input?.titleKeywords?.enabled === 'boolean'
          ? input.titleKeywords.enabled
          : DEFAULT_FILTER_CONFIG.titleKeywords.enabled,
      exclude: dedupeStringList(input?.titleKeywords?.exclude),
      include: dedupeStringList(input?.titleKeywords?.include),
      missingFieldPolicy: normalizeMissingPolicy(input?.titleKeywords?.missingFieldPolicy),
    },
    salary: {
      enabled:
        typeof input?.salary?.enabled === 'boolean'
          ? input.salary.enabled
          : DEFAULT_FILTER_CONFIG.salary.enabled,
      minDailyYuan: normalizeThreshold(input?.salary?.minDailyYuan),
      minMonthlyK: normalizeThreshold(input?.salary?.minMonthlyK),
      rangeCompareMode: salaryCompareMode,
      missingFieldPolicy: normalizeMissingPolicy(input?.salary?.missingFieldPolicy),
    },
    hrActivity: {
      enabled:
        typeof input?.hrActivity?.enabled === 'boolean'
          ? input.hrActivity.enabled
          : DEFAULT_FILTER_CONFIG.hrActivity.enabled,
      maxAllowedLevel,
      missingFieldPolicy: normalizeMissingPolicy(input?.hrActivity?.missingFieldPolicy),
    },
    jdKeywords: {
      enabled:
        typeof input?.jdKeywords?.enabled === 'boolean'
          ? input.jdKeywords.enabled
          : DEFAULT_FILTER_CONFIG.jdKeywords.enabled,
      exclude: dedupeStringList(input?.jdKeywords?.exclude),
      include: dedupeStringList(input?.jdKeywords?.include),
      includeMode: jdIncludeMode,
      missingFieldPolicy: normalizeMissingPolicy(input?.jdKeywords?.missingFieldPolicy),
    },
    cardBadge: {
      enabled:
        typeof input?.cardBadge?.enabled === 'boolean'
          ? input.cardBadge.enabled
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
