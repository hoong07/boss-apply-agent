import type { MissingFieldPolicy, ParsedSalary, SalaryFilterConfig } from '../shared/filterTypes';

function normalizeSalaryRaw(raw: string): string {
  return raw
    .replace(/\s+/g, '')
    .replace(/[～〜—–－]/g, '-')
    .replace(/·/g, '·')
    .replace(/•/g, '·')
    .trim();
}

/**
 * 解析 Boss 直聘薪资文本为统一结构：
 * - 实习日薪：150-200元/天、200/天、180元/日、150～200元/天 -> unit: 'daily'
 * - 全职月薪：15-25K、12-18k·14薪、10K -> unit: 'monthly_k'
 * - 面议 / 时薪 / 年薪 / 空值 / 无法解析 -> unit: 'unknown'
 */
export function parseSalaryText(raw?: string | null): ParsedSalary {
  const original = (raw ?? '').trim();
  if (!original) {
    return { unit: 'unknown', raw: '' };
  }

  const normalized = normalizeSalaryRaw(original);
  if (/面议|时薪|\/时|元\/小时|\/小时|年薪|\/年|万\/年/i.test(normalized)) {
    return { unit: 'unknown', raw: original };
  }

  // Daily internship salary: e.g. 150-200元/天, 200/天, 180元/日
  const dailyMatch = normalized.match(/^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?(?:元)?\/(?:天|日)$/);
  if (dailyMatch) {
    const first = Number.parseFloat(dailyMatch[1]);
    const second = dailyMatch[2] ? Number.parseFloat(dailyMatch[2]) : first;
    if (Number.isFinite(first) && Number.isFinite(second) && first >= 0 && second >= 0) {
      return {
        unit: 'daily',
        min: Math.min(first, second),
        max: Math.max(first, second),
        raw: original,
      };
    }
  }

  // Monthly K salary: e.g. 15-25K, 12-18k·14薪, 10K
  const monthlyMatch = normalized.match(
    /^(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))[kK](?:[·\.]?(\d{1,2})薪)?$/,
  );
  if (monthlyMatch) {
    const first = Number.parseFloat(monthlyMatch[1]);
    const second = Number.parseFloat(monthlyMatch[2]);
    const months = monthlyMatch[3] ? Number.parseInt(monthlyMatch[3], 10) : undefined;
    if (Number.isFinite(first) && Number.isFinite(second) && first >= 0 && second >= 0) {
      return {
        unit: 'monthly_k',
        min: Math.min(first, second),
        max: Math.max(first, second),
        months: months && months >= 12 ? months : undefined,
        raw: original,
      };
    }
  }

  const singleMonthlyMatch = normalized.match(/^(\d+(?:\.\d+)?)[kK](?:[·\.]?(\d{1,2})薪)?$/);
  if (singleMonthlyMatch) {
    const value = Number.parseFloat(singleMonthlyMatch[1]);
    const months = singleMonthlyMatch[2] ? Number.parseInt(singleMonthlyMatch[2], 10) : undefined;
    if (Number.isFinite(value) && value >= 0) {
      return {
        unit: 'monthly_k',
        min: value,
        max: value,
        months: months && months >= 12 ? months : undefined,
        raw: original,
      };
    }
  }

  return { unit: 'unknown', raw: original };
}

export function evaluateSalaryRule(
  rawSalary: string | undefined,
  config: SalaryFilterConfig,
  fallbackPolicy: MissingFieldPolicy,
): { action: 'allow' | 'skip'; reason?: string; shortReason?: string; warning?: string } {
  const policy = config.missingFieldPolicy ?? fallbackPolicy;
  const hasDailyThreshold =
    typeof config.minDailyYuan === 'number' && Number.isFinite(config.minDailyYuan) && config.minDailyYuan > 0;
  const hasMonthlyThreshold =
    typeof config.minMonthlyK === 'number' && Number.isFinite(config.minMonthlyK) && config.minMonthlyK > 0;

  if (!hasDailyThreshold && !hasMonthlyThreshold) {
    return { action: 'allow' };
  }

  const parsed = parseSalaryText(rawSalary);
  if (parsed.unit === 'unknown') {
    if (policy === 'skip') {
      return {
        action: 'skip',
        reason: `薪资字段无法解析（${parsed.raw || '空'}），按严格策略跳过`,
        shortReason: '薪资未知',
      };
    }
    return {
      action: 'allow',
      warning: `[薪资下限] 未解析到有效薪资（${parsed.raw || '空'}），按默认策略放行`,
    };
  }

  // Cross-unit protection: daily salary compares ONLY with minDailyYuan; monthly K compares ONLY with minMonthlyK
  if (parsed.unit === 'daily') {
    if (!hasDailyThreshold) {
      return { action: 'allow' };
    }
    const threshold = config.minDailyYuan!;
    const comparedValue = config.rangeCompareMode === 'min_gte_min' ? parsed.min : parsed.max;
    if (comparedValue < threshold) {
      return {
        action: 'skip',
        reason: `实习日薪低于下限（${parsed.raw}，要求≥${threshold}元/天）`,
        shortReason: `低于${threshold}/天`,
      };
    }
    return { action: 'allow' };
  }

  if (!hasMonthlyThreshold) {
    return { action: 'allow' };
  }
  const threshold = config.minMonthlyK!;
  const comparedValue = config.rangeCompareMode === 'min_gte_min' ? parsed.min : parsed.max;
  if (comparedValue < threshold) {
    return {
      action: 'skip',
      reason: `全职月薪低于下限（${parsed.raw}，要求≥${threshold}K）`,
      shortReason: `低于${threshold}K`,
    };
  }
  return { action: 'allow' };
}
