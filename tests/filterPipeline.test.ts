import { describe, expect, it } from 'vitest';
import {
  CardFilterPipeline,
  countEnabledFilterRules,
  DetailFilterPipeline,
} from '../src/engine/filterPipeline';
import { DEFAULT_APPLY_CONFIG } from '../src/shared/constants';
import { DEFAULT_FILTER_CONFIG, type FilterConfig } from '../src/shared/filterTypes';
import type { JobSummary } from '../src/shared/types';
import { normalizeFilterConfig } from '../src/storage/filterConfigRepo';

function makeJob(overrides: Partial<JobSummary> = {}): JobSummary {
  return {
    jobKey: 'boss:1',
    title: 'React 前端开发实习生',
    company: '星辰科技',
    salary: '180-220元/天',
    alreadyCommunicated: false,
    cardIndex: 0,
    ...overrides,
  };
}

describe('filterPipeline', () => {
  it('passes through completely when global enabled is false', async () => {
    const filterConfig: FilterConfig = normalizeFilterConfig({
      ...DEFAULT_FILTER_CONFIG,
      enabled: false,
      companyBlacklist: { enabled: true, matchMode: 'contains', companies: ['星辰'] },
      hrActivity: { enabled: true, maxAllowedLevel: 'today' },
    });

    const cardPipeline = new CardFilterPipeline();
    const detailPipeline = new DetailFilterPipeline();

    expect(
      cardPipeline.evaluate({ job: makeJob(), config: DEFAULT_APPLY_CONFIG, filterConfig }).action,
    ).toBe('allow');
    expect(
      (
        await detailPipeline.evaluate(
          {
            job: makeJob(),
            detail: { hrActiveText: '半年前活跃', description: '大小周' },
            config: DEFAULT_APPLY_CONFIG,
            filterConfig,
          },
          new AbortController().signal,
        )
      ).action,
    ).toBe('allow');
    expect(countEnabledFilterRules(filterConfig)).toBe(2);
  });

  it('short-circuits Stage 1 rules in priority order: blacklist -> title -> salary', () => {
    const filterConfig: FilterConfig = normalizeFilterConfig({
      enabled: true,
      defaultMissingFieldPolicy: 'allow',
      companyBlacklist: { enabled: true, matchMode: 'contains', companies: ['外包公司'] },
      titleKeywords: { enabled: true, exclude: ['驻场'], include: ['React'] },
      salary: { enabled: true, minDailyYuan: 200, minMonthlyK: 18, rangeCompareMode: 'max_gte_min' },
    });

    const pipeline = new CardFilterPipeline();

    // Priority 1: blacklist beats title and salary
    const hitBlacklist = pipeline.evaluate({
      job: makeJob({ company: '某外包公司（北京）', title: '驻场开发', salary: '100元/天' }),
      config: DEFAULT_APPLY_CONFIG,
      filterConfig,
    });
    expect(hitBlacklist.action).toBe('skip');
    expect(hitBlacklist.ruleId).toBe('company_blacklist');

    // Priority 2: title exclude beats include and salary
    const hitTitleExclude = pipeline.evaluate({
      job: makeJob({ title: 'React 驻场实习生', salary: '100元/天' }),
      config: DEFAULT_APPLY_CONFIG,
      filterConfig,
    });
    expect(hitTitleExclude.action).toBe('skip');
    expect(hitTitleExclude.ruleId).toBe('title_keywords');
    expect(hitTitleExclude.reason).toContain('驻场');

    // Title include miss
    const hitTitleInclude = pipeline.evaluate({
      job: makeJob({ title: 'Vue 前端实习生' }),
      config: DEFAULT_APPLY_CONFIG,
      filterConfig,
    });
    expect(hitTitleInclude.action).toBe('skip');
    expect(hitTitleInclude.ruleId).toBe('title_keywords');

    // Priority 3: salary below floor
    const hitSalary = pipeline.evaluate({
      job: makeJob({ salary: '120-150元/天' }),
      config: DEFAULT_APPLY_CONFIG,
      filterConfig,
    });
    expect(hitSalary.action).toBe('skip');
    expect(hitSalary.ruleId).toBe('salary_threshold');

    // All pass
    expect(
      pipeline.evaluate({
        job: makeJob(),
        config: DEFAULT_APPLY_CONFIG,
        filterConfig,
      }).action,
    ).toBe('allow');
  });

  it('supports company exact vs contains matchMode and full-width parentheses normalization', () => {
    const exactCfg = normalizeFilterConfig({
      enabled: true,
      companyBlacklist: { enabled: true, matchMode: 'exact', companies: ['星辰科技(北京)'] },
    });
    const pipeline = new CardFilterPipeline();
    expect(
      pipeline.evaluate({
        job: makeJob({ company: '星辰科技（北京）' }),
        config: DEFAULT_APPLY_CONFIG,
        filterConfig: exactCfg,
      }).ruleId,
    ).toBe('company_blacklist');
    expect(
      pipeline.evaluate({
        job: makeJob({ company: '星辰科技（北京）有限公司' }),
        config: DEFAULT_APPLY_CONFIG,
        filterConfig: exactCfg,
      }).action,
    ).toBe('allow');
  });

  it('evaluates Stage 2 HR activity, JD keywords (any/all), missingFieldPolicy, and Phase 3 async slot', async () => {
    const filterConfig: FilterConfig = normalizeFilterConfig({
      enabled: true,
      defaultMissingFieldPolicy: 'allow',
      hrActivity: { enabled: true, maxAllowedLevel: 'within_3_days' },
      jdKeywords: {
        enabled: true,
        exclude: ['大小周'],
        include: ['React', 'TypeScript'],
        includeMode: 'all',
        missingFieldPolicy: 'skip',
      },
    });

    const pipeline = new DetailFilterPipeline();
    const signal = new AbortController().signal;

    // HR activity too old
    const oldHr = await pipeline.evaluate(
      {
        job: makeJob(),
        detail: { hrActiveText: '本月活跃', description: 'React TypeScript' },
        config: DEFAULT_APPLY_CONFIG,
        filterConfig,
      },
      signal,
    );
    expect(oldHr.action).toBe('skip');
    expect(oldHr.ruleId).toBe('hr_activity');

    // HR missing follows global default 'allow' with warning, then JD missing follows rule 'skip'
    const missingBoth = await pipeline.evaluate(
      {
        job: makeJob(),
        detail: {},
        config: DEFAULT_APPLY_CONFIG,
        filterConfig,
      },
      signal,
    );
    expect(missingBoth.warnings.some((w) => w.includes('HR 活跃度'))).toBe(true);
    expect(missingBoth.action).toBe('skip');
    expect(missingBoth.ruleId).toBe('jd_keywords');

    // JD exclude hit
    const jdExclude = await pipeline.evaluate(
      {
        job: makeJob(),
        detail: { hrActiveText: '今日活跃', description: 'React TypeScript 大小周' },
        config: DEFAULT_APPLY_CONFIG,
        filterConfig,
      },
      signal,
    );
    expect(jdExclude.ruleId).toBe('jd_keywords');
    expect(jdExclude.reason).toContain('大小周');

    // JD includeMode='all' misses TypeScript
    const jdAllMiss = await pipeline.evaluate(
      {
        job: makeJob(),
        detail: { hrActiveText: '今日活跃', description: '熟悉 React 框架' },
        config: DEFAULT_APPLY_CONFIG,
        filterConfig,
      },
      signal,
    );
    expect(jdAllMiss.ruleId).toBe('jd_keywords');

    // Phase 3 async detail rule slot
    pipeline.registerRule({
      id: 'ai_evaluation',
      name: 'AI 评估',
      evaluate: async () => ({
        action: 'skip',
        ruleId: 'ai_evaluation',
        reason: 'AI 匹配分过低',
        shortReason: 'AI不匹配',
      }),
    });

    const aiHit = await pipeline.evaluate(
      {
        job: makeJob(),
        detail: { hrActiveText: '今日活跃', description: 'React + TypeScript' },
        config: DEFAULT_APPLY_CONFIG,
        filterConfig,
      },
      signal,
    );
    expect(aiHit.action).toBe('skip');
    expect(aiHit.ruleId).toBe('ai_evaluation');
  });
});
