import {
  HR_ACTIVITY_LEVEL_META,
  type FilterConfig,
  type FilterPipelineResult,
  type FilterRuleResult,
  type JobDetailContext,
} from '../shared/filterTypes';
import type { ApplyConfig, JobSummary, RunStats } from '../shared/types';
import { parseHrActivity } from './hrActivityParser';
import { evaluateSalaryRule } from './salaryParser';

export interface FilterDecision {
  action: 'allow' | 'skip';
  reason?: string;
}

export interface PreApplyContext {
  job: JobSummary;
  config: ApplyConfig;
  stats: RunStats;
}

export interface CardFilterContext {
  job: JobSummary;
  config: ApplyConfig;
  filterConfig: FilterConfig;
}

export interface DetailFilterContext {
  job: JobSummary;
  detail: JobDetailContext;
  config: ApplyConfig;
  filterConfig: FilterConfig;
}

export interface CardFilterRule {
  readonly id: FilterRuleResult['ruleId'];
  readonly name: string;
  evaluate(ctx: CardFilterContext): FilterRuleResult;
}

export interface AsyncDetailFilterRule {
  readonly id: NonNullable<FilterRuleResult['ruleId']>;
  readonly name: string;
  evaluate(
    ctx: DetailFilterContext,
    signal: AbortSignal,
  ): Promise<FilterRuleResult> | FilterRuleResult;
}

/**
 * Phase 1 / Phase 3 兼容扩展点：
 * - Phase 1 PreApplyHook 保持向后兼容，可继续注入自定义钩子。
 * - Phase 2 主路径使用两段式 CardFilterPipeline + DetailFilterPipeline。
 * - Phase 3 可通过 AsyncDetailFilterRule 直接插入 DetailFilterPipeline 优先级 6 槽位。
 */
export interface PreApplyHook {
  readonly name: string;
  evaluate(ctx: PreApplyContext, signal: AbortSignal): Promise<FilterDecision> | FilterDecision;
}

export function createPassThroughHook(): PreApplyHook {
  return {
    name: 'mvp-passthrough',
    evaluate: () => ({ action: 'allow' }),
  };
}

export async function runPreApplyHooks(
  hooks: readonly PreApplyHook[],
  ctx: PreApplyContext,
  signal: AbortSignal,
): Promise<FilterDecision> {
  for (const hook of hooks) {
    if (signal.aborted) {
      return { action: 'skip', reason: '任务已中止' };
    }
    const decision = await hook.evaluate(ctx, signal);
    if (decision.action === 'skip') {
      return {
        action: 'skip',
        reason: decision.reason ?? `被过滤钩子 [${hook.name}] 跳过`,
      };
    }
  }
  return { action: 'allow' };
}

function normalizeMatchText(value: string): string {
  return value
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function countEnabledFilterRules(config: FilterConfig): number {
  let count = 0;
  if (config.companyBlacklist.enabled) count += 1;
  if (config.titleKeywords.enabled) count += 1;
  if (config.salary.enabled) count += 1;
  if (config.hrActivity.enabled) count += 1;
  if (config.jdKeywords.enabled) count += 1;
  return count;
}

export function createCompanyBlacklistRule(): CardFilterRule {
  return {
    id: 'company_blacklist',
    name: '公司黑名单',
    evaluate({ job, filterConfig }): FilterRuleResult {
      const cfg = filterConfig.companyBlacklist;
      if (!cfg.enabled) {
        return { action: 'allow' };
      }
      const policy = cfg.missingFieldPolicy ?? filterConfig.defaultMissingFieldPolicy;
      const companyRaw = (job.company ?? '').trim();
      if (!companyRaw || companyRaw === '未知公司') {
        if (policy === 'skip') {
          return {
            action: 'skip',
            ruleId: 'company_blacklist',
            reason: '公司名为空或未知，按严格策略跳过',
            shortReason: '公司未知',
          };
        }
        return {
          action: 'allow',
          warning: '[公司黑名单] 未读到有效公司名，按默认策略放行',
        };
      }

      const normalizedCompany = normalizeMatchText(companyRaw);
      for (const rawEntry of cfg.companies) {
        const entry = normalizeMatchText(rawEntry);
        if (!entry) {
          continue;
        }
        const matched =
          cfg.matchMode === 'exact'
            ? normalizedCompany === entry
            : normalizedCompany.includes(entry);
        if (matched) {
          return {
            action: 'skip',
            ruleId: 'company_blacklist',
            reason: `命中公司黑名单「${rawEntry.trim()}」`,
            shortReason: '黑名单',
          };
        }
      }
      return { action: 'allow' };
    },
  };
}

export function createTitleKeywordsRule(): CardFilterRule {
  return {
    id: 'title_keywords',
    name: '岗位标题关键词',
    evaluate({ job, filterConfig }): FilterRuleResult {
      const cfg = filterConfig.titleKeywords;
      if (!cfg.enabled) {
        return { action: 'allow' };
      }
      const policy = cfg.missingFieldPolicy ?? filterConfig.defaultMissingFieldPolicy;
      const titleRaw = (job.title ?? '').trim();
      if (!titleRaw) {
        if (policy === 'skip') {
          return {
            action: 'skip',
            ruleId: 'title_keywords',
            reason: '岗位标题为空，按严格策略跳过',
            shortReason: '标题缺失',
          };
        }
        return {
          action: 'allow',
          warning: '[岗位标题关键词] 岗位标题为空，按默认策略放行',
        };
      }

      const normalizedTitle = normalizeMatchText(titleRaw);
      for (const rawExclude of cfg.exclude) {
        const kw = normalizeMatchText(rawExclude);
        if (kw && normalizedTitle.includes(kw)) {
          return {
            action: 'skip',
            ruleId: 'title_keywords',
            reason: `标题命中排除词「${rawExclude.trim()}」`,
            shortReason: `排除:${rawExclude.trim()}`,
          };
        }
      }

      const includes = cfg.include.map((s) => s.trim()).filter(Boolean);
      if (includes.length > 0) {
        const matchedAny = includes.some((kw) => normalizedTitle.includes(normalizeMatchText(kw)));
        if (!matchedAny) {
          return {
            action: 'skip',
            ruleId: 'title_keywords',
            reason: `标题未命中包含词（需含任一：${includes.join(' / ')}）`,
            shortReason: '标题不匹配',
          };
        }
      }

      return { action: 'allow' };
    },
  };
}

export function createSalaryThresholdRule(): CardFilterRule {
  return {
    id: 'salary_threshold',
    name: '薪资下限',
    evaluate({ job, filterConfig }): FilterRuleResult {
      const cfg = filterConfig.salary;
      if (!cfg.enabled) {
        return { action: 'allow' };
      }
      const result = evaluateSalaryRule(job.salary, cfg, filterConfig.defaultMissingFieldPolicy);
      if (result.action === 'skip') {
        return {
          action: 'skip',
          ruleId: 'salary_threshold',
          reason: result.reason,
          shortReason: result.shortReason,
        };
      }
      return { action: 'allow', warning: result.warning };
    },
  };
}

export function createHrActivityRule(): AsyncDetailFilterRule {
  return {
    id: 'hr_activity',
    name: 'HR 活跃度',
    evaluate({ detail, filterConfig }): FilterRuleResult {
      const cfg = filterConfig.hrActivity;
      if (!cfg.enabled) {
        return { action: 'allow' };
      }
      const policy = cfg.missingFieldPolicy ?? filterConfig.defaultMissingFieldPolicy;
      const parsed = parseHrActivity(detail.hrActiveText);
      if (!parsed) {
        if (policy === 'skip') {
          return {
            action: 'skip',
            ruleId: 'hr_activity',
            reason: `未识别到 HR 活跃度（${detail.hrActiveText || '空'}），按严格策略跳过`,
            shortReason: '活跃未知',
          };
        }
        return {
          action: 'allow',
          warning: `[HR 活跃度] 未读到可识别活跃度（${detail.hrActiveText || '空'}），按默认策略放行`,
        };
      }

      const thresholdMeta = HR_ACTIVITY_LEVEL_META[cfg.maxAllowedLevel];
      if (parsed.rank > thresholdMeta.rank) {
        return {
          action: 'skip',
          ruleId: 'hr_activity',
          reason: `HR 活跃度过低（当前「${parsed.raw}」，要求不低于「${thresholdMeta.label}」）`,
          shortReason: 'HR不活跃',
        };
      }

      return { action: 'allow' };
    },
  };
}

export function createJdKeywordsRule(): AsyncDetailFilterRule {
  return {
    id: 'jd_keywords',
    name: 'JD 正文关键词',
    evaluate({ detail, filterConfig }): FilterRuleResult {
      const cfg = filterConfig.jdKeywords;
      if (!cfg.enabled) {
        return { action: 'allow' };
      }
      const policy = cfg.missingFieldPolicy ?? filterConfig.defaultMissingFieldPolicy;
      const descRaw = (detail.description ?? '').trim();
      if (!descRaw) {
        if (policy === 'skip') {
          return {
            action: 'skip',
            ruleId: 'jd_keywords',
            reason: '未读到 JD 正文，按严格策略跳过',
            shortReason: 'JD缺失',
          };
        }
        return {
          action: 'allow',
          warning: '[JD 正文关键词] 未读到 JD 正文，按默认策略放行',
        };
      }

      const normalizedDesc = normalizeMatchText(descRaw);
      for (const rawExclude of cfg.exclude) {
        const kw = normalizeMatchText(rawExclude);
        if (kw && normalizedDesc.includes(kw)) {
          return {
            action: 'skip',
            ruleId: 'jd_keywords',
            reason: `JD 命中排除词「${rawExclude.trim()}」`,
            shortReason: `JD排除:${rawExclude.trim()}`,
          };
        }
      }

      const includes = cfg.include.map((s) => s.trim()).filter(Boolean);
      if (includes.length > 0) {
        if (cfg.includeMode === 'all') {
          const missing = includes.filter(
            (kw) => !normalizedDesc.includes(normalizeMatchText(kw)),
          );
          if (missing.length > 0) {
            return {
              action: 'skip',
              ruleId: 'jd_keywords',
              reason: `JD 未全部命中包含词（缺少：${missing.join(' / ')}）`,
              shortReason: 'JD缺关键词',
            };
          }
        } else {
          const matchedAny = includes.some((kw) =>
            normalizedDesc.includes(normalizeMatchText(kw)),
          );
          if (!matchedAny) {
            return {
              action: 'skip',
              ruleId: 'jd_keywords',
              reason: `JD 未命中任一包含词（需含：${includes.join(' / ')}）`,
              shortReason: 'JD不匹配',
            };
          }
        }
      }

      return { action: 'allow' };
    },
  };
}

export class CardFilterPipeline {
  private readonly rules: readonly CardFilterRule[];

  constructor(rules?: readonly CardFilterRule[]) {
    this.rules = rules ?? [
      createCompanyBlacklistRule(),
      createTitleKeywordsRule(),
      createSalaryThresholdRule(),
    ];
  }

  evaluate(ctx: CardFilterContext): FilterPipelineResult {
    if (!ctx.filterConfig.enabled) {
      return { action: 'allow', warnings: [] };
    }

    const warnings: string[] = [];
    for (const rule of this.rules) {
      const result = rule.evaluate(ctx);
      if (result.warning) {
        warnings.push(result.warning);
      }
      if (result.action === 'skip') {
        const ruleId = result.ruleId ?? rule.id;
        return {
          action: 'skip',
          ruleId,
          reason: result.reason ?? `命中规则 [${rule.name}]`,
          shortReason: result.shortReason ?? rule.name,
          warnings,
        };
      }
    }

    return { action: 'allow', warnings };
  }
}

export class DetailFilterPipeline {
  private readonly rules: AsyncDetailFilterRule[];

  constructor(rules?: readonly AsyncDetailFilterRule[]) {
    this.rules = rules
      ? [...rules]
      : [createHrActivityRule(), createJdKeywordsRule()];
  }

  registerRule(rule: AsyncDetailFilterRule): void {
    this.rules.push(rule);
  }

  async evaluate(ctx: DetailFilterContext, signal: AbortSignal): Promise<FilterPipelineResult> {
    if (!ctx.filterConfig.enabled) {
      return { action: 'allow', warnings: [] };
    }

    const warnings: string[] = [];
    for (const rule of this.rules) {
      if (signal.aborted) {
        return { action: 'skip', reason: '任务已中止', warnings };
      }
      const result = await rule.evaluate(ctx, signal);
      if (result.warning) {
        warnings.push(result.warning);
      }
      if (result.action === 'skip') {
        const ruleId = result.ruleId ?? rule.id;
        return {
          action: 'skip',
          ruleId,
          reason: result.reason ?? `命中规则 [${rule.name}]`,
          shortReason: result.shortReason ?? rule.name,
          warnings,
        };
      }
    }

    return { action: 'allow', warnings };
  }
}
