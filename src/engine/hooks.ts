export type { AsyncDetailFilterRule, CardFilterContext, CardFilterRule, DetailFilterContext } from './filterPipeline';

import type { ApplyConfig, JobSummary, RunStats } from '../shared/types';

export interface FilterDecision {
  action: 'allow' | 'skip';
  reason?: string;
}

export interface PreApplyContext {
  job: JobSummary;
  config: ApplyConfig;
  stats: RunStats;
}

/**
 * Phase 2 / Phase 3 原子化扩展点：
 * - Phase 1 MVP 默认使用透传钩子（全部放行）。
 * - Phase 2 可注入关键词/薪资/活跃度/公司黑名单过滤钩子。
 * - Phase 3 可注入 AI Agent 匹配度评估钩子。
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
