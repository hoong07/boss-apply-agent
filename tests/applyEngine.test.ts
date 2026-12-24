import { describe, expect, it, vi } from 'vitest';
import { extractJobKey } from '../src/adapter/bossAdapter';
import type { CardHighlightMode, SiteAdapter } from '../src/adapter/types';
import { ApplyEngine } from '../src/engine/applyEngine';
import type { PreApplyHook } from '../src/engine/hooks';
import { AbortError, Throttler } from '../src/engine/throttler';
import { MIN_DELAY_FLOOR_MS } from '../src/shared/constants';
import type { JobDetailContext } from '../src/shared/filterTypes';
import type {
  ApplyActionResult,
  JobSummary,
  OpenDetailResult,
  RiskSignal,
} from '../src/shared/types';
import { AppliedRepo } from '../src/storage/appliedRepo';
import { ConfigRepo, normalizeApplyConfig } from '../src/storage/configRepo';
import { FilterConfigRepo } from '../src/storage/filterConfigRepo';
import { FilterStatsRepo } from '../src/storage/filterStatsRepo';
import { MemoryStorageAdapter } from '../src/storage/storageAdapter';

function makeJob(index: number, overrides: Partial<JobSummary> = {}): JobSummary {
  return {
    jobKey: `boss:job-${index}`,
    title: `前端开发工程师 ${index}`,
    company: `测试科技 ${index}`,
    salary: '15-25K',
    city: '北京',
    jobUrl: `https://www.zhipin.com/job_detail/job-${index}.html`,
    encryptJobId: `job-${index}`,
    alreadyCommunicated: false,
    cardIndex: index,
    ...overrides,
  };
}

class MockSiteAdapter implements SiteAdapter {
  isListPage = true;
  batches: JobSummary[][] = [[]];
  batchIdx = 0;
  riskQueue: Array<RiskSignal | null> = [];
  persistentRisk: RiskSignal | null = null;
  openDetailHandler: (job: JobSummary, signal: AbortSignal) => Promise<OpenDetailResult> = async () => ({
    matched: true,
    alreadyCommunicated: false,
  });
  triggerApplyHandler: (job: JobSummary, signal: AbortSignal) => Promise<ApplyActionResult> = async () => ({
    status: 'applied',
  });
  highlights: Array<{ jobKey: string; mode: CardHighlightMode }> = [];
  buttonHighlights: CardHighlightMode[] = [];
  filteredMarks: Array<{ jobKey: string; reason: string }> = [];
  clearFilteredMarksCalls = 0;
  clearHighlightsCalls = 0;
  openDetailCalls: string[] = [];
  triggerApplyCalls: string[] = [];
  detailContextMap = new Map<string, JobDetailContext>();
  scrollCalls = 0;

  isJobListPage(): boolean {
    return this.isListPage;
  }

  scanVisibleJobs(): JobSummary[] {
    return this.batches[Math.min(this.batchIdx, this.batches.length - 1)] ?? [];
  }

  async openJobDetail(job: JobSummary, signal: AbortSignal): Promise<OpenDetailResult> {
    this.openDetailCalls.push(job.jobKey);
    return this.openDetailHandler(job, signal);
  }

  extractJobDetailContext(job: JobSummary): JobDetailContext {
    return this.detailContextMap.get(job.jobKey) ?? {};
  }

  highlightJobCard(job: JobSummary, mode: CardHighlightMode): void {
    this.highlights.push({ jobKey: job.jobKey, mode });
  }

  highlightDetailChatButton(mode: CardHighlightMode): void {
    this.buttonHighlights.push(mode);
  }

  clearHighlights(): void {
    this.clearHighlightsCalls += 1;
  }

  markCardFiltered(job: JobSummary, shortReason: string): void {
    this.filteredMarks.push({ jobKey: job.jobKey, reason: shortReason });
  }

  clearFilteredMarks(): void {
    this.clearFilteredMarksCalls += 1;
  }

  async triggerApply(job: JobSummary, signal: AbortSignal): Promise<ApplyActionResult> {
    this.triggerApplyCalls.push(job.jobKey);
    return this.triggerApplyHandler(job, signal);
  }

  async scrollForMoreJobs(): Promise<boolean> {
    this.scrollCalls += 1;
    if (this.batchIdx + 1 < this.batches.length) {
      this.batchIdx += 1;
      return true;
    }
    return false;
  }

  detectRiskSignal(): RiskSignal | null {
    if (this.persistentRisk) {
      return this.persistentRisk;
    }
    if (this.riskQueue.length > 0) {
      return this.riskQueue.shift() ?? null;
    }
    return null;
  }

  getDiagnostics(): string[] {
    return [];
  }
}

function createFastThrottler(recordedDelays: number[] = []): Throttler {
  return new Throttler({
    random: () => 0.5,
    sleep: async (ms, signal) => {
      recordedDelays.push(ms);
      if (signal?.aborted) {
        throw new AbortError();
      }
    },
  });
}

describe('ApplyEngine', () => {
  it('completes main apply flow with scrolling and marks dedupe records', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const adapter = new MockSiteAdapter();
    const delays: number[] = [];

    adapter.batches = [
      [makeJob(1), makeJob(2)],
      [makeJob(1), makeJob(2), makeJob(3)],
    ];

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler: createFastThrottler(delays),
    });

    await engine.start({ maxApplyCount: 10, minDelayMs: 4000, maxDelayMs: 8000 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('completed');
    expect(snap.stats.appliedCount).toBe(3);
    expect(snap.stats.totalAppliedHistory).toBe(3);
    expect(adapter.triggerApplyCalls).toEqual(['boss:job-1', 'boss:job-2', 'boss:job-3']);
    expect(delays.every((ms) => ms >= MIN_DELAY_FLOOR_MS)).toBe(true);
    expect(await appliedRepo.has('boss:job-1')).toBe(true);
    expect(await appliedRepo.has('boss:job-3')).toBe(true);
  });

  it('performs double deduplication (page already communicated + local AppliedRepo)', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    await appliedRepo.markApplied({
      jobKey: 'boss:job-2',
      title: '前端开发工程师 2',
      company: '测试科技 2',
      appliedAt: Date.now(),
    });

    const adapter = new MockSiteAdapter();
    adapter.batches = [
      [
        makeJob(1, { alreadyCommunicated: true }),
        makeJob(2),
        makeJob(3),
      ],
    ];

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler: createFastThrottler(),
    });

    await engine.start({ maxApplyCount: 10 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('completed');
    expect(snap.stats.appliedCount).toBe(1);
    expect(snap.stats.skippedCount).toBe(2);
    expect(adapter.triggerApplyCalls).toEqual(['boss:job-3']);
  });

  it('stops immediately when maxApplyCount is reached', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const adapter = new MockSiteAdapter();
    adapter.batches = [[makeJob(1), makeJob(2), makeJob(3), makeJob(4)]];

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler: createFastThrottler(),
    });

    await engine.start({ maxApplyCount: 2 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('completed');
    expect(snap.stats.appliedCount).toBe(2);
    expect(adapter.triggerApplyCalls).toEqual(['boss:job-1', 'boss:job-2']);
  });

  it('supports immediate manual emergency stop during throttling sleep', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const adapter = new MockSiteAdapter();
    adapter.batches = [[makeJob(1), makeJob(2), makeJob(3)]];

    let engineRef!: ApplyEngine;
    const throttler = new Throttler({
      sleep: (_ms, signal) =>
        new Promise<void>((resolve, reject) => {
          signal?.addEventListener(
            'abort',
            () => {
              reject(new AbortError());
            },
            { once: true },
          );
          // Trigger emergency stop as soon as we enter the first cooldown sleep
          queueMicrotask(() => engineRef.stop());
          void resolve;
        }),
    });

    engineRef = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler,
    });

    await engineRef.start({ maxApplyCount: 10 });

    const snap = engineRef.getSnapshot();
    expect(snap.status).toBe('idle');
    expect(snap.stats.appliedCount).toBe(1);
    expect(adapter.triggerApplyCalls).toEqual(['boss:job-1']);
    expect(adapter.buttonHighlights.at(-1)).toBe('clear');
    expect(adapter.highlights.at(-1)).toEqual({ jobKey: 'boss:job-1', mode: 'clear' });
  });

  it('immediately trips into paused_risk on risk signal without counting apply or writing dedupe', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const adapter = new MockSiteAdapter();
    adapter.batches = [[makeJob(1), makeJob(2)]];
    adapter.triggerApplyHandler = async () => ({
      status: 'risk',
      risk: {
        kind: 'daily_limit',
        reason: '今日沟通次数已达平台上限',
        matchedText: '沟通已达上限',
        detectedAt: Date.now(),
      },
    });

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler: createFastThrottler(),
    });

    await engine.start({ maxApplyCount: 10 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('paused_risk');
    expect(snap.activeRisk?.kind).toBe('daily_limit');
    expect(snap.stats.appliedCount).toBe(0);
    expect(await appliedRepo.count()).toBe(0);
    expect(adapter.triggerApplyCalls).toEqual(['boss:job-1']);
    expect(adapter.buttonHighlights.at(-1)).toBe('clear');
  });

  it('trips into paused_risk after reaching consecutive failure threshold', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const adapter = new MockSiteAdapter();
    adapter.batches = [[makeJob(1), makeJob(2), makeJob(3), makeJob(4)]];
    adapter.triggerApplyHandler = async () => ({
      status: 'failed',
      reason: '按钮未响应',
    });

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler: createFastThrottler(),
    });

    await engine.start({ maxApplyCount: 10, maxConsecutiveFailures: 2 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('paused_risk');
    expect(snap.activeRisk?.kind).toBe('consecutive_failures');
    expect(snap.stats.failedCount).toBe(2);
    expect(adapter.triggerApplyCalls).toEqual(['boss:job-1', 'boss:job-2']);
  });

  it('executes Dry-Run mode without clicking apply or writing dedupe storage', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const adapter = new MockSiteAdapter();
    adapter.batches = [[makeJob(1), makeJob(2), makeJob(3)]];

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler: createFastThrottler(),
    });

    await engine.start({ dryRun: true, maxApplyCount: 2 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('completed');
    expect(snap.stats.dryRunCount).toBe(2);
    expect(snap.stats.appliedCount).toBe(0);
    expect(adapter.triggerApplyCalls).toEqual([]);
    expect(await appliedRepo.count()).toBe(0);
    expect(adapter.clearHighlightsCalls).toBe(1);
    expect(adapter.highlights.filter((h) => h.mode === 'dry-run')).toHaveLength(2);
    expect(adapter.buttonHighlights).toEqual(['dry-run', 'dry-run']);
  });

  it('prioritizes !matched over alreadyCommunicated, clears highlights, and trips circuit breaker after 3 consecutive mismatches', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const adapter = new MockSiteAdapter();
    adapter.batches = [[makeJob(1), makeJob(2), makeJob(3), makeJob(4)]];
    adapter.openDetailHandler = async () => ({
      matched: false,
      alreadyCommunicated: true,
      reason: '等待职位详情面板匹配超时（标题失配）',
    });

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler: createFastThrottler(),
    });

    await engine.start({ dryRun: false, maxApplyCount: 10, maxConsecutiveFailures: 3 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('paused_risk');
    expect(snap.activeRisk?.kind).toBe('consecutive_failures');
    expect(snap.stats.failedCount).toBe(3);
    expect(snap.stats.skippedCount).toBe(0);
    expect(snap.stats.appliedCount).toBe(0);
    expect(adapter.triggerApplyCalls).toEqual([]);
    expect(await appliedRepo.count()).toBe(0);
    expect(adapter.highlights.filter((h) => h.mode === 'dry-run')).toHaveLength(0);
    expect(adapter.buttonHighlights.filter((m) => m === 'dry-run')).toHaveLength(0);
    expect(adapter.buttonHighlights.every((m) => m === 'clear')).toBe(true);
  });

  it('respects Phase 2 PreApplyHook filtering decisions', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const adapter = new MockSiteAdapter();
    adapter.batches = [
      [
        makeJob(1, { company: '外包公司A' }),
        makeJob(2, { company: '核心自研公司B' }),
      ],
    ];

    const blacklistHook: PreApplyHook = {
      name: 'company-blacklist',
      evaluate: ({ job }) =>
        job.company.includes('外包')
          ? { action: 'skip', reason: '命中黑名单关键词：外包' }
          : { action: 'allow' },
    };

    const hookSpy = vi.spyOn(blacklistHook, 'evaluate');

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler: createFastThrottler(),
      hooks: [blacklistHook],
    });

    await engine.start({ maxApplyCount: 5 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('completed');
    expect(hookSpy).toHaveBeenCalledTimes(2);
    expect(snap.stats.skippedCount).toBe(1);
    expect(snap.stats.appliedCount).toBe(1);
    expect(adapter.triggerApplyCalls).toEqual(['boss:job-2']);
  });

  it('enforces the hard 2000ms throttling floor in both ConfigRepo and Throttler', () => {
    const normalized = normalizeApplyConfig({ minDelayMs: 300, maxDelayMs: 500, maxApplyCount: 999 });
    expect(normalized.minDelayMs).toBe(MIN_DELAY_FLOOR_MS);
    expect(normalized.maxDelayMs).toBe(MIN_DELAY_FLOOR_MS);
    expect(normalized.maxApplyCount).toBe(100);

    const throttler = new Throttler({ random: () => 0 });
    expect(throttler.computeDelayMs(100, 500)).toBe(MIN_DELAY_FLOOR_MS);
  });

  it('extracts stable jobKey with encryptJobId -> URL -> normalized title::company fallback', () => {
    expect(
      extractJobKey({
        encryptJobId: 'abc123',
        jobUrl: 'https://www.zhipin.com/job_detail/xyz999.html',
        title: 'Frontend',
        company: 'Acme',
      }),
    ).toBe('boss:abc123');

    expect(
      extractJobKey({
        jobUrl: 'https://www.zhipin.com/job_detail/xyz999.html?ka=search',
        title: 'Frontend',
        company: 'Acme',
      }),
    ).toBe('boss:xyz999');

    expect(
      extractJobKey({
        title: '  Senior   Frontend  ',
        company: '  Acme   Corp ',
      }),
    ).toBe('senior frontend::acme corp');
  });

  it('BUG-4 Policy 2: records appliedCount + appliedRepo dedupe and pauses for manual takeover when dialogDismissFailed=true', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const adapter = new MockSiteAdapter();
    adapter.batches = [[makeJob(1), makeJob(2)]];
    adapter.triggerApplyHandler = async () => ({
      status: 'applied',
      clicked: true,
      dialogDismissFailed: true,
      warningReason: '消息已发送并已记录去重，但自动关闭「留在此页」弹窗失败，请手动关闭后继续',
    });

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler: createFastThrottler(),
    });

    await engine.start({ maxApplyCount: 10 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('paused_risk');
    expect(snap.activeRisk?.kind).toBe('dialog_dismiss_failed');
    expect(snap.stats.appliedCount).toBe(1);
    expect(snap.stats.totalAppliedHistory).toBe(1);
    expect(await appliedRepo.has('boss:job-1')).toBe(true);
    expect(adapter.triggerApplyCalls).toEqual(['boss:job-1']);
    expect(snap.logs.some((log) => log.level === 'warn' && log.message.includes('留在此页'))).toBe(
      true,
    );

    // Subsequent run after user closes dialog must skip job-1 via local dedupe
    adapter.triggerApplyHandler = async () => ({ status: 'applied', clicked: true });
    await engine.start({ maxApplyCount: 10 });
    const snap2 = engine.getSnapshot();
    expect(snap2.status).toBe('completed');
    expect(snap2.stats.skippedCount).toBe(1);
    expect(snap2.stats.appliedCount).toBe(1);
    expect(adapter.triggerApplyCalls).toEqual(['boss:job-1', 'boss:job-2']);
  });

  it('BUG-4 Policy 3: enforces safety cooldown after a failed click, but skips cooldown when no click occurred', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const adapter = new MockSiteAdapter();
    const delays: number[] = [];

    adapter.batches = [[makeJob(1), makeJob(2), makeJob(3)]];
    adapter.triggerApplyHandler = async (job) => {
      if (job.jobKey === 'boss:job-1') {
        return { status: 'failed', clicked: true, reason: '状态切换超时' };
      }
      if (job.jobKey === 'boss:job-2') {
        return { status: 'failed', clicked: false, reason: '残留发送成功弹窗关闭失败' };
      }
      return { status: 'applied', clicked: true };
    };

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      throttler: createFastThrottler(delays),
    });

    await engine.start({
      maxApplyCount: 5,
      minDelayMs: 4000,
      maxDelayMs: 8000,
      maxConsecutiveFailures: 3,
    });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('completed');
    expect(snap.stats.failedCount).toBe(2);
    expect(snap.stats.appliedCount).toBe(1);
    // Expected 2 cooldown sleeps: 1 after job-1 (clicked:true failed) + 1 after job-3 (applied).
    // job-2 (clicked:false failed) must NOT sleep.
    expect(delays).toHaveLength(2);
    expect(delays.every((ms) => ms >= MIN_DELAY_FLOOR_MS)).toBe(true);
  });

  it('Phase 2: Stage 1 skips before openJobDetail, Stage 2 skips before triggerApply with breath delay, and neither writes dedupe nor counts failures', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const filterConfigRepo = new FilterConfigRepo(storage);
    const filterStatsRepo = new FilterStatsRepo(storage);

    await filterConfigRepo.save({
      enabled: true,
      companyBlacklist: { enabled: true, matchMode: 'contains', companies: ['黑名单科技'] },
      hrActivity: { enabled: true, maxAllowedLevel: 'within_3_days' },
      cardBadge: { enabled: true },
    });

    const adapter = new MockSiteAdapter();
    adapter.batches = [
      [
        makeJob(1, { company: '黑名单科技A' }),
        makeJob(2, { company: '正常公司B' }),
        makeJob(3, { company: '优质公司C' }),
      ],
    ];
    adapter.detailContextMap.set('boss:job-2', { hrActiveText: '半年前活跃' });
    adapter.detailContextMap.set('boss:job-3', { hrActiveText: '今日活跃' });

    const breathDelays: number[] = [];
    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      filterConfigRepo,
      filterStatsRepo,
      throttler: createFastThrottler(undefined),
      detailBreathRandom: () => 0.5,
      detailBreathSleep: async (ms) => {
        breathDelays.push(ms);
      },
    });

    await engine.start({ dryRun: true, maxApplyCount: 10 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('completed');
    expect(snap.stats.cardFilteredCount).toBe(1);
    expect(snap.stats.detailFilteredCount).toBe(1);
    expect(snap.stats.skippedCount).toBe(2);
    expect(snap.stats.dryRunCount).toBe(1);
    expect(snap.stats.failedCount).toBe(0);
    expect(snap.stats.filterHitsByRule).toEqual({
      company_blacklist: 1,
      hr_activity: 1,
    });

    // Stage 1 zero-click: job-1 NEVER opens detail
    expect(adapter.openDetailCalls).toEqual(['boss:job-2', 'boss:job-3']);
    // Stage 2: breath interval strictly within 400..800ms
    expect(breathDelays).toEqual([600]);
    // Both filtered cards got lightweight marks
    expect(adapter.filteredMarks.map((m) => m.jobKey)).toEqual(['boss:job-1', 'boss:job-2']);
    // Filtered jobs never written to dedupe repo
    expect(await appliedRepo.count()).toBe(0);
    // Persisted stats synced for Side Panel
    const persistedStats = await filterStatsRepo.load();
    expect(persistedStats.cardFilteredCount).toBe(1);
    expect(persistedStats.detailFilteredCount).toBe(1);
  });

  it('resets filterConfig to default disabled state and clears filtered marks when applyExternalFilterConfig receives undefined', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const filterConfigRepo = new FilterConfigRepo(storage);
    const adapter = new MockSiteAdapter();

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      filterConfigRepo,
    });

    await engine.updateFilterConfig({
      enabled: true,
      companyBlacklist: { enabled: true, matchMode: 'contains', companies: ['外包'] },
    });
    expect(engine.getSnapshot().filterConfig.enabled).toBe(true);

    engine.applyExternalFilterConfig(undefined);
    const snap = engine.getSnapshot();
    expect(snap.filterConfig.enabled).toBe(false);
    expect(snap.filterConfig.companyBlacklist.companies).toEqual([]);
    expect(adapter.clearFilteredMarksCalls).toBe(1);
  });

  it('BUG-5 #7: handles 3 consecutive agency/subsidiary mismatch jobs (interleaved with Stage 2 filter skip) with info notice logs and never trips circuit breaker', async () => {
    const storage = new MemoryStorageAdapter();
    const configRepo = new ConfigRepo(storage);
    const appliedRepo = new AppliedRepo(storage);
    const filterConfigRepo = new FilterConfigRepo(storage);

    await filterConfigRepo.save({
      enabled: true,
      hrActivity: { enabled: true, maxAllowedLevel: 'within_3_days' },
    });

    const adapter = new MockSiteAdapter();
    adapter.batches = [
      [
        makeJob(1, { company: '至顶科技' }),
        makeJob(2, { company: '品牌B' }),
        makeJob(3, { company: '品牌C' }),
        makeJob(4, { company: '品牌D' }),
      ],
    ];
    adapter.openDetailHandler = async (job) => ({
      matched: true,
      alreadyCommunicated: false,
      notice: `详情匹配提示（已由职位 ID 确认代招/主体差异）：左卡「${job.company}」vs 右侧「代招机构 · 招聘经理」`,
    });
    // Interleave Stage 2 skip on job-2
    adapter.detailContextMap.set('boss:job-1', { hrActiveText: '今日活跃' });
    adapter.detailContextMap.set('boss:job-2', { hrActiveText: '半年前活跃' });
    adapter.detailContextMap.set('boss:job-3', { hrActiveText: '今日活跃' });
    adapter.detailContextMap.set('boss:job-4', { hrActiveText: '今日活跃' });

    const engine = new ApplyEngine({
      adapter,
      appliedRepo,
      configRepo,
      filterConfigRepo,
      throttler: createFastThrottler(),
      detailBreathSleep: async () => {},
    });

    await engine.start({ dryRun: true, maxApplyCount: 10, maxConsecutiveFailures: 3 });

    const snap = engine.getSnapshot();
    expect(snap.status).toBe('completed');
    expect(snap.stats.failedCount).toBe(0);
    expect(snap.stats.detailFilteredCount).toBe(1);
    expect(snap.stats.dryRunCount).toBe(3);
    expect(snap.logs.filter((l) => l.level === 'info' && l.message.includes('详情匹配提示'))).toHaveLength(4);
  });
});
