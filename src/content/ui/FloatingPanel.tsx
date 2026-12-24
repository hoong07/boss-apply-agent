import { useEffect, useRef, useState } from 'react';
import type { SiteAdapter } from '../../adapter/types';
import type { ApplyEngine } from '../../engine/applyEngine';
import { countEnabledFilterRules } from '../../engine/filterPipeline';
import { MAX_APPLY_COUNT, MIN_APPLY_COUNT, MIN_DELAY_FLOOR_MS } from '../../shared/constants';
import type { EngineSnapshot, EngineStatus } from '../../shared/types';
import type { PanelPositionRepo } from '../../storage/panelPositionRepo';
import { useDraggablePosition } from './useDraggablePosition';

interface FloatingPanelProps {
  engine: ApplyEngine;
  adapter: SiteAdapter;
  positionRepo?: PanelPositionRepo;
  onRegisterToggle: (handler: () => boolean) => void;
  onRegisterResetPosition?: (handler: () => Promise<void>) => void;
}

const STATUS_META: Record<EngineStatus, { label: string; tone: string }> = {
  idle: { label: '待命', tone: 'idle' },
  running: { label: '运行中', tone: 'running' },
  stopping: { label: '急停中', tone: 'warn' },
  paused_risk: { label: '风控熔断', tone: 'danger' },
  completed: { label: '已完成', tone: 'success' },
  error: { label: '异常', tone: 'danger' },
};

function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function FloatingPanel({
  engine,
  adapter,
  positionRepo,
  onRegisterToggle,
  onRegisterResetPosition,
}: FloatingPanelProps) {
  const [snapshot, setSnapshot] = useState<EngineSnapshot>(() => engine.getSnapshot());
  const [visible, setVisible] = useState(true);
  const visibleRef = useRef(true);
  const [expanded, setExpanded] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);
  const [isJobPage, setIsJobPage] = useState(() => adapter.isJobListPage());

  const [maxApplyInput, setMaxApplyInput] = useState(() => String(snapshot.config.maxApplyCount));
  const [minSecInput, setMinSecInput] = useState(() => String(snapshot.config.minDelayMs / 1000));
  const [maxSecInput, setMaxSecInput] = useState(() => String(snapshot.config.maxDelayMs / 1000));

  const logListRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const {
    isDragging,
    wrapperStyle,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    consumeDragClick,
    resetPosition,
  } = useDraggablePosition({
    positionRepo,
    containerRef,
    expanded,
    visible,
  });

  useEffect(() => {
    const unsubscribe = engine.subscribe((next) => {
      setSnapshot(next);
      setMaxApplyInput(String(next.config.maxApplyCount));
      setMinSecInput(String(Number((next.config.minDelayMs / 1000).toFixed(1))));
      setMaxSecInput(String(Number((next.config.maxDelayMs / 1000).toFixed(1))));
    });
    return unsubscribe;
  }, [engine]);

  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  useEffect(() => {
    onRegisterToggle(() => {
      const nextVisible = !visibleRef.current;
      visibleRef.current = nextVisible;
      setVisible(nextVisible);
      setExpanded(true);
      return nextVisible;
    });
  }, [onRegisterToggle]);

  useEffect(() => {
    onRegisterResetPosition?.(async () => {
      await resetPosition();
    });
  }, [onRegisterResetPosition, resetPosition]);

  useEffect(() => {
    const checkRoute = () => setIsJobPage(adapter.isJobListPage());
    const intervalId = window.setInterval(checkRoute, 1500);
    window.addEventListener('popstate', checkRoute);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('popstate', checkRoute);
    };
  }, [adapter]);

  useEffect(() => {
    if (logListRef.current) {
      logListRef.current.scrollTop = logListRef.current.scrollHeight;
    }
  }, [snapshot.logs.length]);

  if (!visible) {
    return null;
  }

  const isBusy = snapshot.status === 'running' || snapshot.status === 'stopping';
  const statusInfo = STATUS_META[snapshot.status];
  const minDelayFloorSec = MIN_DELAY_FLOOR_MS / 1000;

  const commitConfigChanges = async () => {
    const parsedMaxApply = Number(maxApplyInput);
    const parsedMinSec = Number(minSecInput);
    const parsedMaxSec = Number(maxSecInput);

    const safeMinMs = Math.max(
      MIN_DELAY_FLOOR_MS,
      Math.round((Number.isFinite(parsedMinSec) ? parsedMinSec : 4) * 1000),
    );
    const safeMaxMs = Math.max(
      safeMinMs,
      Math.round((Number.isFinite(parsedMaxSec) ? parsedMaxSec : 9) * 1000),
    );
    const safeMaxApply = Math.min(
      MAX_APPLY_COUNT,
      Math.max(MIN_APPLY_COUNT, Math.round(Number.isFinite(parsedMaxApply) ? parsedMaxApply : 20)),
    );

    await engine.updateConfig({
      maxApplyCount: safeMaxApply,
      minDelayMs: safeMinMs,
      maxDelayMs: safeMaxMs,
    });
  };

  const handleToggleDryRun = async () => {
    if (isBusy) {
      return;
    }
    await engine.updateConfig({ dryRun: !snapshot.config.dryRun });
  };

  const handlePrimaryAction = async () => {
    if (snapshot.status === 'running') {
      engine.stop();
      return;
    }
    if (snapshot.status === 'stopping') {
      return;
    }
    await commitConfigChanges();
    void engine.start();
  };

  const handleConfirmClear = async () => {
    await engine.clearAppliedHistory();
    setConfirmClear(false);
  };

  const handleToggleAutoFilter = async () => {
    if (isBusy) {
      return;
    }
    await engine.updateFilterConfig({ enabled: !snapshot.filterConfig.enabled });
  };

  const enabledRuleCount = countEnabledFilterRules(snapshot.filterConfig);

  if (!expanded) {
    return (
      <div
        ref={containerRef}
        className="baa-drag-wrap"
        style={wrapperStyle}
      >
        <button
          type="button"
          className={`baa-capsule baa-tone-${statusInfo.tone} ${isDragging ? 'baa-dragging' : ''}`}
          onPointerDown={(e) => handlePointerDown(e)}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onClick={() => {
            if (consumeDragClick()) {
              return;
            }
            setExpanded(true);
          }}
          title="点击展开 Boss Apply Agent 控制面板（按住拖动位置）"
        >
          <span className={`baa-dot baa-dot-${statusInfo.tone}`} />
          <span className="baa-capsule-title">Boss Apply</span>
          <span className="baa-capsule-metric">
            {snapshot.config.dryRun
              ? `试跑 ${snapshot.stats.dryRunCount}`
              : `已投 ${snapshot.stats.appliedCount}/${snapshot.config.maxApplyCount}`}
          </span>
        </button>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="baa-drag-wrap" style={wrapperStyle}>
      <section className="baa-panel" aria-label="Boss Apply Agent 控制面板">
        <header
          className={`baa-header baa-drag-handle ${isDragging ? 'baa-dragging' : ''}`}
          onPointerDown={(e) => handlePointerDown(e, { ignoreInteractive: true })}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          title="按住头部可自由拖动悬浮窗位置"
        >
          <div className="baa-header-top">
            <div className="baa-title-group">
              <span className="baa-logo">B</span>
              <div className="baa-title-row">
                <span className="baa-title">Boss Apply Agent</span>
                <span className="baa-tag">P2</span>
              </div>
            </div>
            <div className="baa-header-actions">
              <button
                type="button"
                className="baa-icon-btn"
                onClick={() => setExpanded(false)}
                title="折叠为胶囊"
                aria-label="折叠面板"
              >
                ─
              </button>
              <button
                type="button"
                className="baa-icon-btn"
                onClick={() => setVisible(false)}
                title="隐藏面板（可在侧边栏重新开启）"
                aria-label="隐藏面板"
              >
                ×
              </button>
            </div>
          </div>
          <div className="baa-header-sub">
            <div className="baa-subtitle">限速自动投递 · 双去重 · 风控熔断</div>
            <span className={`baa-badge baa-badge-${statusInfo.tone}`}>
              <span className={`baa-dot baa-dot-${statusInfo.tone}`} />
              {statusInfo.label}
            </span>
          </div>
        </header>

        <div className="baa-filter-bar">
          <div className="baa-filter-bar-text">
            自动筛选：{snapshot.filterConfig.enabled ? '开' : '关'} · 已启用 {enabledRuleCount} 条规则 · 点工具栏图标配规则
          </div>
          <button
            type="button"
            role="switch"
            aria-label="切换自动筛选总开关"
            aria-checked={snapshot.filterConfig.enabled}
            disabled={isBusy}
            className={`baa-switch baa-switch-sm ${snapshot.filterConfig.enabled ? 'baa-switch-on-teal' : ''}`}
            onClick={() => void handleToggleAutoFilter()}
          >
            <span className="baa-switch-thumb" />
          </button>
        </div>

      {!isJobPage && (
        <div className="baa-notice">
          当前非 Boss 职位列表页。请先前往职位搜索/推荐页手动完成筛选，再启动投递。
        </div>
      )}

      {snapshot.activeRisk && (
        <div className="baa-risk-banner" role="alert">
          <div className="baa-risk-title">风控保护已触发 · 已自动暂停</div>
          <div className="baa-risk-body">{snapshot.activeRisk.reason}</div>
          <div className="baa-risk-tip">
            请人工完成验证/登录或调整节奏后再手动重新启动，本工具绝不绕过任何风控校验。
          </div>
        </div>
      )}

      <div className="baa-actions">
        <button
          type="button"
          className={
            snapshot.status === 'running'
              ? 'baa-primary-btn baa-btn-stop'
              : snapshot.config.dryRun
                ? 'baa-primary-btn baa-btn-dryrun'
                : 'baa-primary-btn baa-btn-start'
          }
          disabled={snapshot.status === 'stopping'}
          onClick={() => void handlePrimaryAction()}
        >
          {snapshot.status === 'running'
            ? '急停（立即中止）'
            : snapshot.status === 'stopping'
              ? '正在急停...'
              : snapshot.config.dryRun
                ? '开始 Dry-Run 试跑'
                : '开始限速投递'}
        </button>
      </div>

      <div className="baa-config-grid">
        <label className="baa-field">
          <span className="baa-field-label">单轮上限 (1~100)</span>
          <input
            type="number"
            min={MIN_APPLY_COUNT}
            max={MAX_APPLY_COUNT}
            step={1}
            disabled={isBusy}
            value={maxApplyInput}
            onChange={(e) => setMaxApplyInput(e.target.value)}
            onBlur={() => void commitConfigChanges()}
          />
        </label>

        <label className="baa-field">
          <span className="baa-field-label">最小延迟 (≥{minDelayFloorSec}s)</span>
          <input
            type="number"
            min={minDelayFloorSec}
            max={120}
            step={0.5}
            disabled={isBusy}
            value={minSecInput}
            onChange={(e) => setMinSecInput(e.target.value)}
            onBlur={() => void commitConfigChanges()}
          />
        </label>

        <label className="baa-field">
          <span className="baa-field-label">最大延迟 (s)</span>
          <input
            type="number"
            min={minDelayFloorSec}
            max={120}
            step={0.5}
            disabled={isBusy}
            value={maxSecInput}
            onChange={(e) => setMaxSecInput(e.target.value)}
            onBlur={() => void commitConfigChanges()}
          />
        </label>
      </div>

      <div className="baa-switch-row">
        <div>
          <div className="baa-switch-title">Dry-Run 试跑模式</div>
          <div className="baa-switch-desc">仅高亮与写日志，不点击沟通、不写入去重库</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={snapshot.config.dryRun}
          disabled={isBusy}
          className={`baa-switch ${snapshot.config.dryRun ? 'baa-switch-on' : ''}`}
          onClick={() => void handleToggleDryRun()}
        >
          <span className="baa-switch-thumb" />
        </button>
      </div>

      <div className="baa-stats-grid">
        <div className="baa-stat-card">
          <span className="baa-stat-label">
            {snapshot.config.dryRun ? '本轮试跑' : '本轮成功'}
          </span>
          <span className="baa-stat-value baa-stat-primary">
            {snapshot.config.dryRun ? snapshot.stats.dryRunCount : snapshot.stats.appliedCount}
          </span>
        </div>
        <div className="baa-stat-card">
          <span className="baa-stat-label">已跳过</span>
          <span className="baa-stat-value">{snapshot.stats.skippedCount}</span>
        </div>
        <div className="baa-stat-card">
          <span className="baa-stat-label">历史去重</span>
          <span className="baa-stat-value">{snapshot.stats.totalAppliedHistory}</span>
        </div>
      </div>

      <div className="baa-dedupe-bar">
        <span className="baa-dedupe-hint">
          去重保留 {snapshot.config.dedupeExpireDays} 天 · 当前：
          {snapshot.currentJob ? snapshot.currentJob.title : '无进行中职位'}
        </span>
        {!confirmClear ? (
          <button
            type="button"
            className="baa-link-btn"
            disabled={isBusy || snapshot.stats.totalAppliedHistory === 0}
            onClick={() => setConfirmClear(true)}
          >
            清空去重
          </button>
        ) : (
          <div className="baa-confirm-group">
            <button
              type="button"
              className="baa-confirm-danger"
              onClick={() => void handleConfirmClear()}
            >
              确认清空
            </button>
            <button
              type="button"
              className="baa-confirm-cancel"
              onClick={() => setConfirmClear(false)}
            >
              取消
            </button>
          </div>
        )}
      </div>

      <div className="baa-log-section">
        <div className="baa-log-header">
          <span>实时日志（最近 30 条）</span>
          <span>{snapshot.logs.length}/30</span>
        </div>
        <div className="baa-log-list" ref={logListRef} role="log" aria-live="polite">
          {snapshot.logs.length === 0 ? (
            <div className="baa-log-empty">暂无运行日志，手动筛选职位后点击启动即可。</div>
          ) : (
            snapshot.logs.map((entry) => (
              <div key={entry.id} className={`baa-log-item baa-log-${entry.level}`}>
                <span className="baa-log-time">{formatTime(entry.timestamp)}</span>
                <span className="baa-log-msg">{entry.message}</span>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
    </div>
  );
}
