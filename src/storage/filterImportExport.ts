import {
  HR_ACTIVITY_LEVELS,
  type FilterConfig,
  type FilterExportEnvelope,
  type FilterImportMode,
  type FilterImportResult,
} from '../shared/filterTypes';
import { mergeFilterConfigs, normalizeFilterConfig } from './filterConfigRepo';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateStringArray(
  value: unknown,
  fieldPath: string,
  errors: string[],
): void {
  if (!Array.isArray(value)) {
    errors.push(`字段 ${fieldPath} 必须是字符串数组`);
    return;
  }
  const badIdx = value.findIndex((item) => typeof item !== 'string');
  if (badIdx !== -1) {
    errors.push(`字段 ${fieldPath}[${badIdx}] 必须是字符串`);
  }
}

function validateOptionalMissingPolicy(
  value: unknown,
  fieldPath: string,
  errors: string[],
): void {
  if (value !== undefined && value !== 'allow' && value !== 'skip') {
    errors.push(`字段 ${fieldPath} 仅支持 'allow' 或 'skip'`);
  }
}

function validateOptionalNonNegativeNumber(
  value: unknown,
  fieldPath: string,
  errors: string[],
): void {
  if (value === undefined || value === null) {
    return;
  }
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    errors.push(`字段 ${fieldPath} 必须是非负数字或 null`);
  }
}

export function exportFilterConfig(
  config: FilterConfig,
  now: Date = new Date(),
): FilterExportEnvelope {
  return {
    app: 'boss-apply-agent',
    schemaVersion: 1,
    exportedAt: now.toISOString(),
    filterConfig: normalizeFilterConfig(config),
  };
}

export function serializeFilterConfig(config: FilterConfig, now: Date = new Date()): string {
  return JSON.stringify(exportFilterConfig(config, now), null, 2);
}

export function validateFilterImportPayload(rawJson: string): FilterImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    return {
      ok: false,
      errors: [`JSON 语法解析失败：${error instanceof Error ? error.message : String(error)}`],
    };
  }

  if (!isPlainObject(parsed)) {
    return { ok: false, errors: ['根节点必须是 JSON 对象'] };
  }

  const errors: string[] = [];
  const warnings: string[] = [];

  if ('app' in parsed && parsed.app !== 'boss-apply-agent') {
    errors.push(`不支持的应用标识 app=${String(parsed.app)}，期望 'boss-apply-agent'`);
  }

  const rawSchemaVersion = parsed.schemaVersion;
  if (rawSchemaVersion !== 1) {
    errors.push(`不支持的 schemaVersion=${String(rawSchemaVersion)}，当前仅支持 1`);
  }

  const rawConfig = 'filterConfig' in parsed ? parsed.filterConfig : undefined;
  if (!isPlainObject(rawConfig)) {
    errors.push('缺少有效的 filterConfig 对象');
    return { ok: false, errors };
  }

  if (rawConfig.schemaVersion !== undefined && rawConfig.schemaVersion !== 1) {
    errors.push(
      `filterConfig.schemaVersion=${String(rawConfig.schemaVersion)} 不受支持，仅支持 1`,
    );
  }

  if (typeof rawConfig.enabled !== 'boolean') {
    errors.push('字段 filterConfig.enabled 必须是布尔值');
  }

  if (
    rawConfig.defaultMissingFieldPolicy !== 'allow' &&
    rawConfig.defaultMissingFieldPolicy !== 'skip'
  ) {
    errors.push("字段 filterConfig.defaultMissingFieldPolicy 仅支持 'allow' 或 'skip'");
  }

  // companyBlacklist
  if (!isPlainObject(rawConfig.companyBlacklist)) {
    errors.push('缺少有效的 filterConfig.companyBlacklist 对象');
  } else {
    const cb = rawConfig.companyBlacklist;
    if (typeof cb.enabled !== 'boolean') {
      errors.push('字段 filterConfig.companyBlacklist.enabled 必须是布尔值');
    }
    if (cb.matchMode !== 'contains' && cb.matchMode !== 'exact') {
      errors.push("字段 filterConfig.companyBlacklist.matchMode 仅支持 'contains' 或 'exact'");
    }
    validateStringArray(cb.companies, 'filterConfig.companyBlacklist.companies', errors);
    validateOptionalMissingPolicy(
      cb.missingFieldPolicy,
      'filterConfig.companyBlacklist.missingFieldPolicy',
      errors,
    );
  }

  // titleKeywords
  if (!isPlainObject(rawConfig.titleKeywords)) {
    errors.push('缺少有效的 filterConfig.titleKeywords 对象');
  } else {
    const tk = rawConfig.titleKeywords;
    if (typeof tk.enabled !== 'boolean') {
      errors.push('字段 filterConfig.titleKeywords.enabled 必须是布尔值');
    }
    validateStringArray(tk.exclude, 'filterConfig.titleKeywords.exclude', errors);
    validateStringArray(tk.include, 'filterConfig.titleKeywords.include', errors);
    validateOptionalMissingPolicy(
      tk.missingFieldPolicy,
      'filterConfig.titleKeywords.missingFieldPolicy',
      errors,
    );
  }

  // salary
  if (!isPlainObject(rawConfig.salary)) {
    errors.push('缺少有效的 filterConfig.salary 对象');
  } else {
    const s = rawConfig.salary;
    if (typeof s.enabled !== 'boolean') {
      errors.push('字段 filterConfig.salary.enabled 必须是布尔值');
    }
    validateOptionalNonNegativeNumber(s.minDailyYuan, 'filterConfig.salary.minDailyYuan', errors);
    validateOptionalNonNegativeNumber(s.minMonthlyK, 'filterConfig.salary.minMonthlyK', errors);
    if (s.rangeCompareMode !== 'max_gte_min' && s.rangeCompareMode !== 'min_gte_min') {
      errors.push("字段 filterConfig.salary.rangeCompareMode 仅支持 'max_gte_min' 或 'min_gte_min'");
    }
    validateOptionalMissingPolicy(
      s.missingFieldPolicy,
      'filterConfig.salary.missingFieldPolicy',
      errors,
    );
  }

  // hrActivity
  if (!isPlainObject(rawConfig.hrActivity)) {
    errors.push('缺少有效的 filterConfig.hrActivity 对象');
  } else {
    const hr = rawConfig.hrActivity;
    if (typeof hr.enabled !== 'boolean') {
      errors.push('字段 filterConfig.hrActivity.enabled 必须是布尔值');
    }
    if (!HR_ACTIVITY_LEVELS.includes(hr.maxAllowedLevel as (typeof HR_ACTIVITY_LEVELS)[number])) {
      errors.push(
        `字段 filterConfig.hrActivity.maxAllowedLevel 非法，可选值：${HR_ACTIVITY_LEVELS.join(', ')}`,
      );
    }
    validateOptionalMissingPolicy(
      hr.missingFieldPolicy,
      'filterConfig.hrActivity.missingFieldPolicy',
      errors,
    );
  }

  // jdKeywords
  if (!isPlainObject(rawConfig.jdKeywords)) {
    errors.push('缺少有效的 filterConfig.jdKeywords 对象');
  } else {
    const jd = rawConfig.jdKeywords;
    if (typeof jd.enabled !== 'boolean') {
      errors.push('字段 filterConfig.jdKeywords.enabled 必须是布尔值');
    }
    validateStringArray(jd.exclude, 'filterConfig.jdKeywords.exclude', errors);
    validateStringArray(jd.include, 'filterConfig.jdKeywords.include', errors);
    if (jd.includeMode !== 'any' && jd.includeMode !== 'all') {
      errors.push("字段 filterConfig.jdKeywords.includeMode 仅支持 'any' 或 'all'");
    }
    validateOptionalMissingPolicy(
      jd.missingFieldPolicy,
      'filterConfig.jdKeywords.missingFieldPolicy',
      errors,
    );
  }

  // cardBadge
  if (!isPlainObject(rawConfig.cardBadge)) {
    errors.push('缺少有效的 filterConfig.cardBadge 对象');
  } else if (typeof rawConfig.cardBadge.enabled !== 'boolean') {
    errors.push('字段 filterConfig.cardBadge.enabled 必须是布尔值');
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  if (!('app' in parsed)) {
    warnings.push('导入文件未包含 app 字段，已按 boss-apply-agent 格式解析');
  }

  return {
    ok: true,
    config: normalizeFilterConfig(rawConfig as unknown as Partial<FilterConfig>),
    warnings,
  };
}

export function importFilterConfig(
  rawJson: string,
  mode: FilterImportMode,
  currentConfig: FilterConfig,
): FilterImportResult {
  const validated = validateFilterImportPayload(rawJson);
  if (!validated.ok) {
    return validated;
  }

  const config =
    mode === 'merge' ? mergeFilterConfigs(currentConfig, validated.config) : validated.config;

  return {
    ok: true,
    config,
    warnings: validated.warnings,
  };
}
