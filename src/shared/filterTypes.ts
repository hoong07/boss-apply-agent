export type MissingFieldPolicy = 'allow' | 'skip';

export type FilterRuleId =
  | 'company_blacklist'
  | 'title_keywords'
  | 'salary_threshold'
  | 'hr_activity'
  | 'jd_keywords'
  | 'ai_evaluation';

export type CompanyMatchMode = 'contains' | 'exact';

export type SalaryRangeCompareMode = 'max_gte_min' | 'min_gte_min';

export type JdIncludeMode = 'any' | 'all';

export type HrActivityLevel =
  | 'online_or_just_now'
  | 'today'
  | 'within_3_days'
  | 'this_week'
  | 'within_2_weeks'
  | 'this_month';

export const HR_ACTIVITY_LEVEL_META: Readonly<
  Record<HrActivityLevel, { rank: number; label: string }>
> = {
  online_or_just_now: { rank: 1, label: '刚刚活跃 / 在线' },
  today: { rank: 2, label: '今日活跃' },
  within_3_days: { rank: 3, label: '3日内活跃' },
  this_week: { rank: 4, label: '本周活跃' },
  within_2_weeks: { rank: 5, label: '2周内活跃' },
  this_month: { rank: 6, label: '本月活跃' },
};

export const HR_ACTIVITY_LEVELS: readonly HrActivityLevel[] = [
  'online_or_just_now',
  'today',
  'within_3_days',
  'this_week',
  'within_2_weeks',
  'this_month',
];

export const FILTER_RULE_LABELS: Readonly<Record<FilterRuleId, string>> = {
  company_blacklist: '公司黑名单',
  title_keywords: '岗位标题关键词',
  salary_threshold: '薪资下限',
  hr_activity: 'HR 活跃度',
  jd_keywords: 'JD 正文关键词',
  ai_evaluation: 'AI 评估（预留）',
};

export interface CompanyBlacklistConfig {
  enabled: boolean;
  matchMode: CompanyMatchMode;
  companies: string[];
  missingFieldPolicy?: MissingFieldPolicy;
}

export interface TitleKeywordsConfig {
  enabled: boolean;
  exclude: string[];
  include: string[];
  missingFieldPolicy?: MissingFieldPolicy;
}

export interface SalaryFilterConfig {
  enabled: boolean;
  minDailyYuan: number | null;
  minMonthlyK: number | null;
  rangeCompareMode: SalaryRangeCompareMode;
  missingFieldPolicy?: MissingFieldPolicy;
}

export interface HrActivityFilterConfig {
  enabled: boolean;
  maxAllowedLevel: HrActivityLevel;
  missingFieldPolicy?: MissingFieldPolicy;
}

export interface JdKeywordsConfig {
  enabled: boolean;
  exclude: string[];
  include: string[];
  includeMode: JdIncludeMode;
  missingFieldPolicy?: MissingFieldPolicy;
}

export interface CardBadgeConfig {
  enabled: boolean;
}

export interface FilterConfig {
  schemaVersion: 1;
  enabled: boolean;
  defaultMissingFieldPolicy: MissingFieldPolicy;
  companyBlacklist: CompanyBlacklistConfig;
  titleKeywords: TitleKeywordsConfig;
  salary: SalaryFilterConfig;
  hrActivity: HrActivityFilterConfig;
  jdKeywords: JdKeywordsConfig;
  cardBadge: CardBadgeConfig;
}

export const DEFAULT_FILTER_CONFIG: FilterConfig = {
  schemaVersion: 1,
  enabled: false,
  defaultMissingFieldPolicy: 'allow',
  companyBlacklist: {
    enabled: false,
    matchMode: 'contains',
    companies: [],
  },
  titleKeywords: {
    enabled: false,
    exclude: [],
    include: [],
  },
  salary: {
    enabled: false,
    minDailyYuan: null,
    minMonthlyK: null,
    rangeCompareMode: 'max_gte_min',
  },
  hrActivity: {
    enabled: false,
    maxAllowedLevel: 'within_3_days',
  },
  jdKeywords: {
    enabled: false,
    exclude: [],
    include: [],
    includeMode: 'any',
  },
  cardBadge: {
    enabled: true,
  },
};

export type ParsedSalary =
  | {
      unit: 'daily';
      min: number;
      max: number;
      raw: string;
    }
  | {
      unit: 'monthly_k';
      min: number;
      max: number;
      months?: number;
      raw: string;
    }
  | {
      unit: 'unknown';
      raw: string;
    };

export interface ParsedHrActivity {
  rank: number;
  label: string;
  raw: string;
}

export interface JobDetailContext {
  hrActiveText?: string;
  description?: string;
}

export interface FilterStats {
  cardFilteredCount: number;
  detailFilteredCount: number;
  hitsByRule: Record<string, number>;
  updatedAt: number;
}

export interface FilterRuleResult {
  action: 'allow' | 'skip';
  ruleId?: FilterRuleId;
  reason?: string;
  shortReason?: string;
  warning?: string;
}

export interface FilterPipelineResult {
  action: 'allow' | 'skip';
  ruleId?: FilterRuleId;
  reason?: string;
  shortReason?: string;
  warnings: string[];
}

export interface FilterExportEnvelope {
  app: 'boss-apply-agent';
  schemaVersion: 1;
  exportedAt: string;
  filterConfig: FilterConfig;
}

export type FilterImportMode = 'overwrite' | 'merge';

export type FilterImportResult =
  | {
      ok: true;
      config: FilterConfig;
      warnings: string[];
    }
  | {
      ok: false;
      errors: string[];
    };

export interface PanelPosition {
  left: number;
  top: number;
}
