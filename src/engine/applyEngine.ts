import type { SiteAdapter } from '../adapter/types';
import {
  DEFAULT_APPLY_CONFIG,
  EMPTY_SCROLL_COMPLETE_THRESHOLD,
  MAX_LOG_ENTRIES,
} from '../shared/constants';
import type {
  ApplyConfig,
  EngineSnapshot,
  EngineStatus,
  JobSummary,
  LogEntry,
  LogLevel,
  RiskSignal,
  RunStats,
} from '../shared/types';
import type { AppliedRepo } from '../storage/appliedRepo';
import { type ConfigRepo, normalizeApplyConfig } from '../storage/configRepo';
import { CircuitBreaker } from './circuitBreaker';
import { createPassThroughHook, type PreApplyHook, runPreApplyHooks } from './hooks';
import { isAbortError, Throttler } from './throttler';

export interface ApplyEngineDeps {
  adapter: SiteAdapter;
  appliedRepo: AppliedRepo;
  configRepo: ConfigRepo;
  throttler?: Throttler;
  hooks?: PreApplyHook[];
  now?: () => number;
}

export type EngineListener = (snapshot: EngineSnapshot) => void;

export class ApplyEngine {
  private status: EngineStatus = 'idle';
  private stats: RunStats = {
    appliedCount: 0,
    skippedCount: 0,
    dryRunCount: 0,
    failedCount: 0,
    scannedCount: 0,
    totalAppliedHistory: 0,
  };
  private config: ApplyConfig = { ...DEFAULT_APPLY_CONFIG };
  private activeRisk: RiskSignal | null = null;
  private currentJob: JobSummary | null = null;
  private logs: LogEntry[] = [];
  private logSeq = 0;

  private readonly adapter: SiteAdapter;
  private readonly appliedRepo: AppliedRepo;
  private readonly configRepo: ConfigRepo;
  private readonly throttler: Throttler;
  private readonly circuitBreaker: CircuitBreaker;
  private readonly hooks: PreApplyHook[];
  private readonly now: () => number;
  private readonly listeners = new Set<EngineListener>();

  private abortController: AbortController | null = null;
  private activeRunPromise: Promise<void> | null = null;

  constructor(deps: ApplyEngineDeps) {
    this.adapter = deps.adapter;
    this.appliedRepo = deps.appliedRepo;
    this.configRepo = deps.configRepo;
    this.now = deps.now ?? (() => Date.now());
    this.throttler = deps.throttler ?? new Throttler();
    this.circuitBreaker = new CircuitBreaker(DEFAULT_APPLY_CONFIG.maxConsecutiveFailures, this.now);
    this.hooks = deps.hooks && deps.hooks.length > 0 ? [...deps.hooks] : [createPassThroughHook()];
  }

  async init(): Promise<EngineSnapshot> {
    this.config = await this.configRepo.load();
    this.circuitBreaker.setThreshold(this.config.maxConsecutiveFailures);
    await this.appliedRepo.purgeExpired(this.config.dedupeExpireDays, this.now());
    this.stats.totalAppliedHistory = await this.appliedRepo.count();
    this.emit();
    return this.getSnapshot();
  }

  registerHook(hook: PreApplyHook): void {
    this.hooks.push(hook);
  }

  subscribe(listener: EngineListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): EngineSnapshot {
    return {
      status: this.status,
      stats: { ...this.stats },
      activeRisk: this.activeRisk ? { ...this.activeRisk } : null,
      currentJob: this.currentJob ? { ...this.currentJob } : null,
      logs: this.logs.map((entry) => ({ ...entry })),
      config: { ...this.config },
    };
  }

  async updateConfig(patch: Partial<ApplyConfig>): Promise<ApplyConfig> {
    this.config = await this.configRepo.save(patch);
    this.circuitBreaker.setThreshold(this.config.maxConsecutiveFailures);
    this.emit();
    return { ...this.config };
  }

  async clearAppliedHistory(): Promise<void> {
    await this.appliedRepo.clear();
    this.stats.totalAppliedHistory = 0;
    this.pushLog('warn', '已清空本地去重投递记录');
    this.emit();
  }

  async start(overrideConfig?: Partial<ApplyConfig>): Promise<void> {
    if (this.activeRunPromise) {
      return this.activeRunPromise;
    }

    const loaded = await this.configRepo.load();
    this.config = overrideConfig
      ? await this.configRepo.save({ ...loaded, ...overrideConfig })
      : normalizeApplyConfig(loaded);

    this.circuitBreaker.reset();
    this.circuitBreaker.setThreshold(this.config.maxConsecutiveFailures);
    this.activeRisk = null;
    this.currentJob = null;
    this.adapter.clearHighlights();

    const purged = await this.appliedRepo.purgeExpired(this.config.dedupeExpireDays, this.now());
    const historyCount = await this.appliedRepo.count();
    this.stats = {
      appliedCount: 0,
      skippedCount: 0,
      dryRunCount: 0,
      failedCount: 0,
      scannedCount: 0,
      totalAppliedHistory: historyCount,
    };

    if (purged > 0) {
      this.pushLog('info', `已自动清理 ${purged} 条超期历史去重记录`);
    }

    if (!this.adapter.isJobListPage()) {
      this.status = 'error';
      this.pushLog('error', '当前不在 Boss 直聘职位列表页，请先切换到职位搜索/推荐页后再启动');
      this.emit();
      return;
    }

    const preRisk = this.adapter.detectRiskSignal();
    if (preRisk) {
      this.enterRiskPause(preRisk);
      return;
    }

    const controller = new AbortController();
    this.abortController = controller;
    this.status = 'running';
    this.pushLog(
      'info',
      this.config.dryRun
        ? `启动 Dry-Run 试跑模式（上限 ${this.config.maxApplyCount}，延迟 ${this.config.minDelayMs / 1000}~${this.config.maxDelayMs / 1000}s）`
        : `开始限速自动投递（上限 ${this.config.maxApplyCount}，延迟 ${this.config.minDelayMs / 1000}~${this.config.maxDelayMs / 1000}s）`,
    );
    this.emit();

    const runPromise = this.runLoop(controller.signal).finally(() => {
      if (this.abortController === controller) {
        this.abortController = null;
      }
      if (this.activeRunPromise === runPromise) {
        this.activeRunPromise = null;
      }
    });

    this.activeRunPromise = runPromise;
    return runPromise;
  }

  stop(): void {
    if (!this.abortController || (this.status !== 'running' && this.status !== 'stopping')) {
      return;
    }
    this.status = 'stopping';
    this.pushLog('warn', '收到手动急停指令，正在立即中止...');
    this.emit();
    this.abortController.abort();
  }

  private async runLoop(signal: AbortSignal): Promise<void> {
    const visitedInRun = new Set<string>();
    let emptyScrollRounds = 0;

    try {
      while (!signal.aborted) {
        const loopRisk = this.adapter.detectRiskSignal();
        if (loopRisk) {
          this.enterRiskPause(loopRisk);
          return;
        }

        const scanned = this.adapter.scanVisibleJobs();
        if (scanned.length === 0 && visitedInRun.size === 0) {
          const diagnostics = this.adapter.getDiagnostics();
          for (const note of diagnostics) {
            this.pushLog('warn', note);
          }
        }

        const unseen = scanned.filter((job) => !visitedInRun.has(job.jobKey));

        if (unseen.length === 0) {
          const loadedMore = await this.adapter.scrollForMoreJobs(signal);
          if (signal.aborted) {
            break;
          }
          const afterScroll = this.adapter
            .scanVisibleJobs()
            .filter((job) => !visitedInRun.has(job.jobKey));

          if (!loadedMore && afterScroll.length === 0) {
            emptyScrollRounds += 1;
            this.pushLog(
              'info',
              `滚动后未发现新职位（连续 ${emptyScrollRounds}/${EMPTY_SCROLL_COMPLETE_THRESHOLD} 次）`,
            );
            this.emit();
            if (emptyScrollRounds >= EMPTY_SCROLL_COMPLETE_THRESHOLD) {
              this.finishCompleted('页面职位已全部扫描完毕');
              return;
            }
          } else if (afterScroll.length === 0) {
            emptyScrollRounds += 1;
            if (emptyScrollRounds >= EMPTY_SCROLL_COMPLETE_THRESHOLD) {
              this.finishCompleted('未检测到更多可处理职位');
              return;
            }
          } else {
            emptyScrollRounds = 0;
          }
          continue;
        }

        emptyScrollRounds = 0;

        for (const job of unseen) {
          if (signal.aborted) {
            break;
          }

          visitedInRun.add(job.jobKey);
          this.stats.scannedCount += 1;
          this.currentJob = job;
          this.emit();

          const cardRisk = this.adapter.detectRiskSignal();
          if (cardRisk) {
            this.enterRiskPause(cardRisk);
            return;
          }

          // 1. Page-side dedupe
          if (job.alreadyCommunicated) {
            this.stats.skippedCount += 1;
            this.pushLog('info', `跳过（页面显示已沟通）：${job.title} · ${job.company}`, job.jobKey);
            this.emit();
            continue;
          }

          // 2. Local storage dedupe
          const alreadyInRepo = await this.appliedRepo.has(job.jobKey, this.config.dedupeExpireDays);
          if (alreadyInRepo) {
            this.stats.skippedCount += 1;
            this.pushLog('info', `跳过（本地已投去重）：${job.title} · ${job.company}`, job.jobKey);
            this.emit();
            continue;
          }

          // 3. Phase 2/3 Pre-apply filter hooks
          const hookDecision = await runPreApplyHooks(
            this.hooks,
            { job, config: { ...this.config }, stats: { ...this.stats } },
            signal,
          );
          if (signal.aborted) {
            break;
          }
          if (hookDecision.action === 'skip') {
            this.stats.skippedCount += 1;
            this.pushLog(
              'info',
              `跳过（${hookDecision.reason ?? '规则过滤'}）：${job.title} · ${job.company}`,
              job.jobKey,
            );
            this.emit();
            continue;
          }

          // 4. Open job detail pane and verify match
          const detailResult = await this.adapter.openJobDetail(job, signal);
          if (signal.aborted) {
            break;
          }

          const postDetailRisk = this.adapter.detectRiskSignal();
          if (postDetailRisk) {
            this.enterRiskPause(postDetailRisk);
            return;
          }

          if (!detailResult.matched) {
            this.adapter.highlightJobCard(job, 'clear');
            this.adapter.highlightDetailChatButton('clear');
            this.stats.failedCount += 1;
            const reason = detailResult.reason ?? '详情区未匹配';
            this.pushLog('warn', `打开详情失败（${reason}）：${job.title}`, job.jobKey);
            const tripped = this.circuitBreaker.recordFailure(reason);
            if (tripped) {
              this.enterRiskPause(tripped);
              return;
            }
            this.emit();
            continue;
          }

          if (detailResult.alreadyCommunicated) {
            this.adapter.highlightJobCard(job, 'clear');
            this.adapter.highlightDetailChatButton('clear');
            this.stats.skippedCount += 1;
            this.pushLog('info', `跳过（详情页已沟通）：${job.title} · ${job.company}`, job.jobKey);
            this.emit();
            continue;
          }

          // 5. Re-check risk signal right before apply action
          const preApplyRisk = this.adapter.detectRiskSignal();
          if (preApplyRisk) {
            this.enterRiskPause(preApplyRisk);
            return;
          }

          // 6. Execute Dry-Run or real apply
          if (this.config.dryRun) {
            this.adapter.highlightJobCard(job, 'dry-run');
            this.adapter.highlightDetailChatButton('dry-run');
            this.stats.dryRunCount += 1;
            this.circuitBreaker.recordSuccess();
            this.pushLog(
              'success',
              `[Dry-Run] 试跑命中：${job.title} · ${job.company}（未点击、未写去重）`,
              job.jobKey,
            );
            this.emit();

            if (this.stats.dryRunCount >= this.config.maxApplyCount) {
              this.finishCompleted(`Dry-Run 已达到单轮上限 ${this.config.maxApplyCount}`);
              return;
            }
          } else {
            const actionResult = await this.adapter.triggerApply(job, signal);
            if (signal.aborted) {
              break;
            }

            if (actionResult.status === 'risk') {
              const riskSignal = actionResult.risk ?? {
                kind: 'abnormal_access',
                reason: '投递时触发风控保护，请人工接管',
                detectedAt: this.now(),
              };
              this.enterRiskPause(riskSignal);
              return;
            }

            if (actionResult.status === 'already_communicated') {
              this.adapter.highlightJobCard(job, 'clear');
              this.adapter.highlightDetailChatButton('clear');
              this.stats.skippedCount += 1;
              this.circuitBreaker.recordSuccess();
              this.pushLog('info', `跳过（按钮显示已沟通）：${job.title} · ${job.company}`, job.jobKey);
              this.emit();
              continue;
            }

            if (actionResult.status === 'failed') {
              this.adapter.highlightJobCard(job, 'clear');
              this.adapter.highlightDetailChatButton('clear');
              this.stats.failedCount += 1;
              const reason = actionResult.reason ?? '投递动作未确认成功';
              this.pushLog('warn', `投递失败（${reason}）：${job.title}`, job.jobKey);
              const tripped = this.circuitBreaker.recordFailure(reason);
              if (tripped) {
                this.enterRiskPause(tripped);
                return;
              }
              this.emit();
              if (actionResult.clicked) {
                const waitedMs = await this.throttler.waitNext(
                  this.config.minDelayMs,
                  this.config.maxDelayMs,
                  signal,
                );
                this.pushLog('info', `点击失败后安全节流冷却 ${(waitedMs / 1000).toFixed(1)}s 完成`);
                this.emit();
              }
              continue;
            }

            // Confirmed applied (always record dedupe & stats first even if dialog dismiss failed)
            await this.appliedRepo.markApplied({
              jobKey: job.jobKey,
              title: job.title,
              company: job.company,
              appliedAt: this.now(),
              jobUrl: job.jobUrl,
            });
            this.stats.appliedCount += 1;
            this.stats.totalAppliedHistory = await this.appliedRepo.count();
            this.circuitBreaker.recordSuccess();
            this.adapter.highlightJobCard(job, 'done');
            this.pushLog(
              'success',
              `投递成功 (${this.stats.appliedCount}/${this.config.maxApplyCount})：${job.title} · ${job.company}`,
              job.jobKey,
            );

            if (actionResult.dialogDismissFailed) {
              const warning =
                actionResult.warningReason ??
                '消息已发送并已记录去重，但自动关闭「留在此页」弹窗失败，请手动关闭后继续';
              this.pushLog('warn', warning, job.jobKey);
              this.enterRiskPause({
                kind: 'dialog_dismiss_failed',
                reason: warning,
                detectedAt: this.now(),
              });
              return;
            }

            this.emit();

            if (this.stats.appliedCount >= this.config.maxApplyCount) {
              this.finishCompleted(`已达到本轮投递上限 ${this.config.maxApplyCount}`);
              return;
            }
          }

          // 7. Mandatory safe throttling cooldown before next card
          const waitedMs = await this.throttler.waitNext(
            this.config.minDelayMs,
            this.config.maxDelayMs,
            signal,
          );
          this.pushLog('info', `节流冷却 ${(waitedMs / 1000).toFixed(1)}s 完成`);
          this.emit();
        }
      }

      if (signal.aborted) {
        this.clearActiveHighlights();
        this.currentJob = null;
        this.status = 'idle';
        this.pushLog('warn', '已手动急停，状态恢复待命');
        this.emit();
      }
    } catch (error) {
      if (isAbortError(error) || signal.aborted) {
        this.clearActiveHighlights();
        this.currentJob = null;
        this.status = 'idle';
        this.pushLog('warn', '已手动急停，状态恢复待命');
        this.emit();
        return;
      }

      this.clearActiveHighlights();
      this.currentJob = null;
      this.status = 'error';
      const message = error instanceof Error ? error.message : String(error);
      this.pushLog('error', `运行异常：${message}`);
      this.emit();
    }
  }

  private clearActiveHighlights(): void {
    if (this.currentJob) {
      this.adapter.highlightJobCard(this.currentJob, 'clear');
    }
    this.adapter.highlightDetailChatButton('clear');
  }

  private enterRiskPause(signal: RiskSignal): void {
    this.clearActiveHighlights();
    this.circuitBreaker.tripOnRisk(signal);
    this.activeRisk = { ...signal };
    this.currentJob = null;
    this.status = 'paused_risk';
    this.pushLog('error', `【风控熔断】${signal.reason}`);
    this.emit();
  }

  private finishCompleted(reason: string): void {
    this.currentJob = null;
    this.status = 'completed';
    this.pushLog('success', `本轮结束：${reason}`);
    this.emit();
  }

  private pushLog(level: LogLevel, message: string, jobKey?: string): void {
    this.logSeq += 1;
    const entry: LogEntry = {
      id: `log-${this.logSeq}`,
      timestamp: this.now(),
      level,
      message,
      jobKey,
    };
    this.logs.push(entry);
    if (this.logs.length > MAX_LOG_ENTRIES) {
      this.logs = this.logs.slice(this.logs.length - MAX_LOG_ENTRIES);
    }
  }

  private emit(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
