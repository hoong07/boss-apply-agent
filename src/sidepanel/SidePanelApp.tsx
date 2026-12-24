import { type ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import { countEnabledFilterRules } from '../engine/filterPipeline';
import { BOSS_ORIGIN, STORAGE_KEYS } from '../shared/constants';
import {
  DEFAULT_FILTER_CONFIG,
  FILTER_RULE_LABELS,
  HR_ACTIVITY_LEVEL_META,
  HR_ACTIVITY_LEVELS,
  type FilterConfig,
  type FilterImportMode,
  type FilterRuleId,
  type FilterStats,
  type HrActivityLevel,
  type MissingFieldPolicy,
} from '../shared/filterTypes';
import type { ExtensionMessage } from '../shared/messages';
import {
  FilterConfigRepo,
  normalizeFilterConfig,
  parseKeywordInputText,
} from '../storage/filterConfigRepo';
import { importFilterConfig, serializeFilterConfig } from '../storage/filterImportExport';
import {
  createEmptyFilterStats,
  FilterStatsRepo,
  normalizeFilterStats,
} from '../storage/filterStatsRepo';
import { createDefaultStorageAdapter } from '../storage/storageAdapter';

type TabKey = 'rules' | 'stats' | 'io' | 'ai';

const RULE_ORDER: FilterRuleId[] = [
  'company_blacklist',
  'title_keywords',
  'salary_threshold',
  'hr_activity',
  'jd_keywords',
];

function formatDateTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function SidePanelApp() {
  const storage = useMemo(() => createDefaultStorageAdapter(), []);
  const filterConfigRepo = useMemo(() => new FilterConfigRepo(storage), [storage]);
  const filterStatsRepo = useMemo(() => new FilterStatsRepo(storage), [storage]);

  const [activeTab, setActiveTab] = useState<TabKey>('rules');
  const [filterConfig, setFilterConfig] = useState<FilterConfig>(DEFAULT_FILTER_CONFIG);
  const [filterStats, setFilterStats] = useState<FilterStats>(() => createEmptyFilterStats());
  const [notice, setNotice] = useState<{ tone: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const [openCards, setOpenCards] = useState<Record<string, boolean>>({
    company_blacklist: true,
    title_keywords: true,
    salary_threshold: false,
    hr_activity: false,
    jd_keywords: false,
    card_badge: false,
  });

  // Draft keyword textareas so users can batch-paste comma/newline separated values cleanly
  const [blacklistDraft, setBlacklistDraft] = useState('');
  const [titleExcludeDraft, setTitleExcludeDraft] = useState('');
  const [titleIncludeDraft, setTitleIncludeDraft] = useState('');
  const [jdExcludeDraft, setJdExcludeDraft] = useState('');
  const [jdIncludeDraft, setJdIncludeDraft] = useState('');

  // Import/export state
  const [importJson, setImportJson] = useState('');
  const [importMode, setImportMode] = useState<FilterImportMode>('merge');
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [confirmReset, setConfirmReset] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const syncDraftsFromConfig = (cfg: FilterConfig) => {
    setBlacklistDraft(cfg.companyBlacklist.companies.join('\n'));
    setTitleExcludeDraft(cfg.titleKeywords.exclude.join('\n'));
    setTitleIncludeDraft(cfg.titleKeywords.include.join('\n'));
    setJdExcludeDraft(cfg.jdKeywords.exclude.join('\n'));
    setJdIncludeDraft(cfg.jdKeywords.include.join('\n'));
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      const [cfg, stats] = await Promise.all([filterConfigRepo.load(), filterStatsRepo.load()]);
      if (!active) {
        return;
      }
      setFilterConfig(cfg);
      syncDraftsFromConfig(cfg);
      setFilterStats(stats);
    })();

    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      const listener = (
        changes: Record<string, chrome.storage.StorageChange>,
        areaName: string,
      ) => {
        if (areaName !== 'local') {
          return;
        }
        if (STORAGE_KEYS.FILTER_CONFIG in changes) {
          const next = normalizeFilterConfig(changes[STORAGE_KEYS.FILTER_CONFIG]?.newValue);
          setFilterConfig(next);
          syncDraftsFromConfig(next);
        }
        if (STORAGE_KEYS.FILTER_STATS in changes) {
          setFilterStats(normalizeFilterStats(changes[STORAGE_KEYS.FILTER_STATS]?.newValue));
        }
      };
      chrome.storage.onChanged.addListener(listener);
      return () => {
        active = false;
        chrome.storage.onChanged.removeListener(listener);
      };
    }

    return () => {
      active = false;
    };
  }, [filterConfigRepo, filterStatsRepo]);

  const showNotice = (tone: 'ok' | 'warn' | 'err', text: string) => {
    setNotice({ tone, text });
    window.setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 3500);
  };

  const updateConfig = async (patch: Partial<FilterConfig>) => {
    const next = await filterConfigRepo.save(patch);
    setFilterConfig(next);
  };

  const sendMessageToBossTab = async (message: ExtensionMessage, successText: string) => {
    if (typeof chrome === 'undefined' || !chrome.tabs?.query) {
      showNotice('err', '当前环境不支持标签页通信');
      return;
    }
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !tab.url?.startsWith(BOSS_ORIGIN)) {
        showNotice('warn', '请先切换到 Boss 直聘职位页面后再操作悬浮窗');
        return;
      }
      await chrome.tabs.sendMessage(tab.id, message);
      showNotice('ok', successText);
    } catch {
      showNotice('warn', '未连接到页面悬浮窗，请刷新 Boss 直聘标签页后重试');
    }
  };

  const toggleCard = (id: string) => {
    setOpenCards((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopyExport = async () => {
    const json = serializeFilterConfig(filterConfig);
    try {
      await navigator.clipboard.writeText(json);
      showNotice('ok', '规则 JSON 已复制到剪贴板');
    } catch {
      setImportJson(json);
      showNotice('warn', '剪贴板不可用，已填充至下方文本框便于手动复制');
    }
  };

  const handleDownloadExport = () => {
    const json = serializeFilterConfig(filterConfig);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10);
    link.href = url;
    link.download = `boss-apply-filters-${dateStamp}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showNotice('ok', '规则 JSON 文件已开始下载');
  };

  const handleFileUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) {
      return;
    }
    const text = await file.text();
    setImportJson(text);
    setImportErrors([]);
    showNotice('ok', `已加载文件 ${file.name}，请选择导入模式后点击导入`);
    e.target.value = '';
  };

  const handleImportSubmit = async () => {
    setImportErrors([]);
    const result = importFilterConfig(importJson, importMode, filterConfig);
    if (!result.ok) {
      setImportErrors(result.errors);
      showNotice('err', '规则校验未通过，未修改当前配置');
      return;
    }
    const saved = await filterConfigRepo.replace(result.config);
    setFilterConfig(saved);
    syncDraftsFromConfig(saved);
    showNotice(
      result.warnings.length > 0 ? 'warn' : 'ok',
      importMode === 'merge' ? '已合并去重导入筛选规则' : '已覆盖导入筛选规则',
    );
  };

  const handleResetDefaults = async () => {
    const reset = await filterConfigRepo.reset();
    setFilterConfig(reset);
    syncDraftsFromConfig(reset);
    setConfirmReset(false);
    setImportErrors([]);
    showNotice('ok', '已恢复默认筛选规则');
  };

  const totalFiltered = filterStats.cardFilteredCount + filterStats.detailFilteredCount;
  const maxRuleHits = Math.max(
    1,
    ...RULE_ORDER.map((id) => filterStats.hitsByRule[id] ?? 0),
  );
  const enabledCount = countEnabledFilterRules(filterConfig);

  const renderMissingPolicySelect = (
    value: MissingFieldPolicy | undefined,
    onChange: (policy: MissingFieldPolicy | undefined) => void,
  ) => (
    <label className="sp-inline-field">
      <span>字段缺失策略</span>
      <select
        value={value ?? 'inherit'}
        onChange={(e) => {
          const val = e.target.value;
          onChange(val === 'inherit' ? undefined : (val as MissingFieldPolicy));
        }}
      >
        <option value="inherit">
          跟随全局（{filterConfig.defaultMissingFieldPolicy === 'allow' ? '默认放行' : '严格跳过'}）
        </option>
        <option value="allow">放行（记录提示）</option>
        <option value="skip">严格跳过</option>
      </select>
    </label>
  );

  return (
    <div className="sp-app">
      <header className="sp-header">
        <div className="sp-brand">
          <span className="sp-logo">B</span>
          <div>
            <div className="sp-title-row">
              <h1>Boss Apply Agent</h1>
              <span className="sp-tag">Phase 2</span>
            </div>
            <p className="sp-sub">
              自动筛选：{filterConfig.enabled ? `开启（${enabledCount} 条）` : '已关闭'}
            </p>
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={filterConfig.enabled}
          aria-label="自动筛选总开关"
          className={`sp-switch ${filterConfig.enabled ? 'sp-switch-on' : ''}`}
          onClick={() => void updateConfig({ enabled: !filterConfig.enabled })}
        >
          <span className="sp-switch-thumb" />
        </button>
      </header>

      <div className="sp-toolbar">
        <button
          type="button"
          className="sp-btn-secondary"
          onClick={() =>
            void sendMessageToBossTab({ type: 'TOGGLE_PANEL' }, '已切换页面悬浮控制栏')
          }
        >
          切换页面悬浮栏
        </button>
        <button
          type="button"
          className="sp-btn-secondary"
          onClick={() =>
            void sendMessageToBossTab(
              { type: 'RESET_PANEL_POSITION' },
              '已重置悬浮窗到右下角默认位置',
            )
          }
        >
          重置悬浮窗位置
        </button>
      </div>

      {notice && (
        <div className={`sp-notice sp-notice-${notice.tone}`} role="status">
          {notice.text}
        </div>
      )}

      <nav className="sp-tabs" aria-label="侧边栏导航">
        {(
          [
            ['rules', '筛选规则'],
            ['stats', '拦截统计'],
            ['io', '导入导出'],
            ['ai', 'AI 助手'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`sp-tab ${activeTab === key ? 'sp-tab-active' : ''}`}
            onClick={() => setActiveTab(key)}
          >
            {label}
          </button>
        ))}
      </nav>

      <main className="sp-main">
        {activeTab === 'rules' && (
          <div className="sp-stack">
            <div className="sp-global-policy">
              <span>全局默认缺失策略</span>
              <select
                value={filterConfig.defaultMissingFieldPolicy}
                onChange={(e) =>
                  void updateConfig({
                    defaultMissingFieldPolicy: e.target.value as MissingFieldPolicy,
                  })
                }
              >
                <option value="allow">放行并记录提示（推荐）</option>
                <option value="skip">严格跳过</option>
              </select>
            </div>

            {/* 1. 公司黑名单 */}
            <section className="sp-card">
              <div className="sp-card-header">
                <button
                  type="button"
                  className="sp-card-title-btn"
                  onClick={() => toggleCard('company_blacklist')}
                >
                  <span className="sp-stage-pill">Stage 1</span>
                  <span>1. 公司黑名单</span>
                  <span className="sp-meta-count">{filterConfig.companyBlacklist.companies.length}</span>
                </button>
                <input
                  type="checkbox"
                  checked={filterConfig.companyBlacklist.enabled}
                  onChange={(e) =>
                    void updateConfig({
                      companyBlacklist: {
                        ...filterConfig.companyBlacklist,
                        enabled: e.target.checked,
                      },
                    })
                  }
                  aria-label="启用公司黑名单"
                />
              </div>
              {openCards.company_blacklist && (
                <div className="sp-card-body">
                  <label className="sp-inline-field">
                    <span>匹配方式</span>
                    <select
                      value={filterConfig.companyBlacklist.matchMode}
                      onChange={(e) =>
                        void updateConfig({
                          companyBlacklist: {
                            ...filterConfig.companyBlacklist,
                            matchMode: e.target.value as 'contains' | 'exact',
                          },
                        })
                      }
                    >
                      <option value="contains">包含匹配（推荐）</option>
                      <option value="exact">精确匹配</option>
                    </select>
                  </label>
                  <label className="sp-field">
                    <span>黑名单公司（逗号/换行批量粘贴，自动去重）</span>
                    <textarea
                      rows={3}
                      value={blacklistDraft}
                      placeholder="例如：外包A&#10;人力派遣B"
                      onChange={(e) => setBlacklistDraft(e.target.value)}
                      onBlur={() =>
                        void updateConfig({
                          companyBlacklist: {
                            ...filterConfig.companyBlacklist,
                            companies: parseKeywordInputText(blacklistDraft),
                          },
                        })
                      }
                    />
                  </label>
                  {renderMissingPolicySelect(
                    filterConfig.companyBlacklist.missingFieldPolicy,
                    (policy) =>
                      void updateConfig({
                        companyBlacklist: {
                          ...filterConfig.companyBlacklist,
                          missingFieldPolicy: policy,
                        },
                      }),
                  )}
                </div>
              )}
            </section>

            {/* 2. 岗位标题关键词 */}
            <section className="sp-card">
              <div className="sp-card-header">
                <button
                  type="button"
                  className="sp-card-title-btn"
                  onClick={() => toggleCard('title_keywords')}
                >
                  <span className="sp-stage-pill">Stage 1</span>
                  <span>2. 岗位标题关键词</span>
                </button>
                <input
                  type="checkbox"
                  checked={filterConfig.titleKeywords.enabled}
                  onChange={(e) =>
                    void updateConfig({
                      titleKeywords: {
                        ...filterConfig.titleKeywords,
                        enabled: e.target.checked,
                      },
                    })
                  }
                  aria-label="启用岗位标题关键词"
                />
              </div>
              {openCards.title_keywords && (
                <div className="sp-card-body">
                  <label className="sp-field">
                    <span>排除词（命中任一即跳过）</span>
                    <textarea
                      rows={2}
                      value={titleExcludeDraft}
                      placeholder="例如：外包、驻场、销售、会计"
                      onChange={(e) => setTitleExcludeDraft(e.target.value)}
                      onBlur={() =>
                        void updateConfig({
                          titleKeywords: {
                            ...filterConfig.titleKeywords,
                            exclude: parseKeywordInputText(titleExcludeDraft),
                          },
                        })
                      }
                    />
                  </label>
                  <label className="sp-field">
                    <span>包含词（非空时须命中任一）</span>
                    <textarea
                      rows={2}
                      value={titleIncludeDraft}
                      placeholder="例如：前端、React、TypeScript"
                      onChange={(e) => setTitleIncludeDraft(e.target.value)}
                      onBlur={() =>
                        void updateConfig({
                          titleKeywords: {
                            ...filterConfig.titleKeywords,
                            include: parseKeywordInputText(titleIncludeDraft),
                          },
                        })
                      }
                    />
                  </label>
                  {renderMissingPolicySelect(
                    filterConfig.titleKeywords.missingFieldPolicy,
                    (policy) =>
                      void updateConfig({
                        titleKeywords: {
                          ...filterConfig.titleKeywords,
                          missingFieldPolicy: policy,
                        },
                      }),
                  )}
                </div>
              )}
            </section>

            {/* 3. 薪资下限双模式 */}
            <section className="sp-card">
              <div className="sp-card-header">
                <button
                  type="button"
                  className="sp-card-title-btn"
                  onClick={() => toggleCard('salary_threshold')}
                >
                  <span className="sp-stage-pill">Stage 1</span>
                  <span>3. 薪资下限（日薪/月薪双模式）</span>
                </button>
                <input
                  type="checkbox"
                  checked={filterConfig.salary.enabled}
                  onChange={(e) =>
                    void updateConfig({
                      salary: {
                        ...filterConfig.salary,
                        enabled: e.target.checked,
                      },
                    })
                  }
                  aria-label="启用薪资下限筛选"
                />
              </div>
              {openCards.salary_threshold && (
                <div className="sp-card-body">
                  <div className="sp-grid-2">
                    <label className="sp-field">
                      <span>实习日薪下限 (元/天)</span>
                      <input
                        type="number"
                        min={0}
                        placeholder="留空不限"
                        value={filterConfig.salary.minDailyYuan ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          void updateConfig({
                            salary: {
                              ...filterConfig.salary,
                              minDailyYuan: raw === '' ? null : Math.max(0, Number(raw)),
                            },
                          });
                        }}
                      />
                    </label>
                    <label className="sp-field">
                      <span>全职月薪下限 (K)</span>
                      <input
                        type="number"
                        min={0}
                        placeholder="留空不限"
                        value={filterConfig.salary.minMonthlyK ?? ''}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          void updateConfig({
                            salary: {
                              ...filterConfig.salary,
                              minMonthlyK: raw === '' ? null : Math.max(0, Number(raw)),
                            },
                          });
                        }}
                      />
                    </label>
                  </div>
                  <label className="sp-inline-field">
                    <span>区间比较口径</span>
                    <select
                      value={filterConfig.salary.rangeCompareMode}
                      onChange={(e) =>
                        void updateConfig({
                          salary: {
                            ...filterConfig.salary,
                            rangeCompareMode: e.target.value as 'max_gte_min' | 'min_gte_min',
                          },
                        })
                      }
                    >
                      <option value="max_gte_min">上限 ≥ 门槛（宽松）</option>
                      <option value="min_gte_min">下限 ≥ 门槛（严格）</option>
                    </select>
                  </label>
                  {renderMissingPolicySelect(filterConfig.salary.missingFieldPolicy, (policy) =>
                    void updateConfig({
                      salary: {
                        ...filterConfig.salary,
                        missingFieldPolicy: policy,
                      },
                    }),
                  )}
                </div>
              )}
            </section>

            {/* 4. HR 活跃度 */}
            <section className="sp-card">
              <div className="sp-card-header">
                <button
                  type="button"
                  className="sp-card-title-btn"
                  onClick={() => toggleCard('hr_activity')}
                >
                  <span className="sp-stage-pill sp-stage-2">Stage 2</span>
                  <span>4. HR 活跃度</span>
                </button>
                <input
                  type="checkbox"
                  checked={filterConfig.hrActivity.enabled}
                  onChange={(e) =>
                    void updateConfig({
                      hrActivity: {
                        ...filterConfig.hrActivity,
                        enabled: e.target.checked,
                      },
                    })
                  }
                  aria-label="启用 HR 活跃度筛选"
                />
              </div>
              {openCards.hr_activity && (
                <div className="sp-card-body">
                  <label className="sp-inline-field">
                    <span>最低活跃要求</span>
                    <select
                      value={filterConfig.hrActivity.maxAllowedLevel}
                      onChange={(e) =>
                        void updateConfig({
                          hrActivity: {
                            ...filterConfig.hrActivity,
                            maxAllowedLevel: e.target.value as HrActivityLevel,
                          },
                        })
                      }
                    >
                      {HR_ACTIVITY_LEVELS.map((level) => (
                        <option key={level} value={level}>
                          不低于「{HR_ACTIVITY_LEVEL_META[level].label}」
                        </option>
                      ))}
                    </select>
                  </label>
                  {renderMissingPolicySelect(
                    filterConfig.hrActivity.missingFieldPolicy,
                    (policy) =>
                      void updateConfig({
                        hrActivity: {
                          ...filterConfig.hrActivity,
                          missingFieldPolicy: policy,
                        },
                      }),
                  )}
                </div>
              )}
            </section>

            {/* 5. JD 正文关键词 */}
            <section className="sp-card">
              <div className="sp-card-header">
                <button
                  type="button"
                  className="sp-card-title-btn"
                  onClick={() => toggleCard('jd_keywords')}
                >
                  <span className="sp-stage-pill sp-stage-2">Stage 2</span>
                  <span>5. JD 正文关键词</span>
                </button>
                <input
                  type="checkbox"
                  checked={filterConfig.jdKeywords.enabled}
                  onChange={(e) =>
                    void updateConfig({
                      jdKeywords: {
                        ...filterConfig.jdKeywords,
                        enabled: e.target.checked,
                      },
                    })
                  }
                  aria-label="启用 JD 正文关键词筛选"
                />
              </div>
              {openCards.jd_keywords && (
                <div className="sp-card-body">
                  <label className="sp-field">
                    <span>排除词（命中任一即跳过）</span>
                    <textarea
                      rows={2}
                      value={jdExcludeDraft}
                      placeholder="例如：大小周、无双休、需自备电脑"
                      onChange={(e) => setJdExcludeDraft(e.target.value)}
                      onBlur={() =>
                        void updateConfig({
                          jdKeywords: {
                            ...filterConfig.jdKeywords,
                            exclude: parseKeywordInputText(jdExcludeDraft),
                          },
                        })
                      }
                    />
                  </label>
                  <label className="sp-field">
                    <span>包含词</span>
                    <textarea
                      rows={2}
                      value={jdIncludeDraft}
                      placeholder="例如：React、TypeScript、Next.js"
                      onChange={(e) => setJdIncludeDraft(e.target.value)}
                      onBlur={() =>
                        void updateConfig({
                          jdKeywords: {
                            ...filterConfig.jdKeywords,
                            include: parseKeywordInputText(jdIncludeDraft),
                          },
                        })
                      }
                    />
                  </label>
                  <label className="sp-inline-field">
                    <span>包含词模式</span>
                    <select
                      value={filterConfig.jdKeywords.includeMode}
                      onChange={(e) =>
                        void updateConfig({
                          jdKeywords: {
                            ...filterConfig.jdKeywords,
                            includeMode: e.target.value as 'any' | 'all',
                          },
                        })
                      }
                    >
                      <option value="any">命中任一（any）</option>
                      <option value="all">全部命中（all）</option>
                    </select>
                  </label>
                  {renderMissingPolicySelect(
                    filterConfig.jdKeywords.missingFieldPolicy,
                    (policy) =>
                      void updateConfig({
                        jdKeywords: {
                          ...filterConfig.jdKeywords,
                          missingFieldPolicy: policy,
                        },
                      }),
                  )}
                </div>
              )}
            </section>

            {/* 6. 卡片轻标记 */}
            <section className="sp-card">
              <div className="sp-card-header">
                <button
                  type="button"
                  className="sp-card-title-btn"
                  onClick={() => toggleCard('card_badge')}
                >
                  <span className="sp-stage-pill sp-stage-ui">UI</span>
                  <span>6. 卡片命中轻标记</span>
                </button>
                <input
                  type="checkbox"
                  checked={filterConfig.cardBadge.enabled}
                  onChange={(e) =>
                    void updateConfig({
                      cardBadge: { enabled: e.target.checked },
                    })
                  }
                  aria-label="启用卡片命中轻标记"
                />
              </div>
              {openCards.card_badge && (
                <div className="sp-card-body">
                  <p className="sp-helper">
                    被规则过滤的卡片将显示轻量「已过滤 · 原因」角标并降低透明度（绝不隐藏原卡片），重启新一轮或关闭筛选时自动无痕还原。
                  </p>
                </div>
              )}
            </section>
          </div>
        )}

        {activeTab === 'stats' && (
          <div className="sp-stack">
            <div className="sp-stats-row">
              <div className="sp-stat-box">
                <span className="sp-stat-label">总拦截</span>
                <span className="sp-stat-num">{totalFiltered}</span>
              </div>
              <div className="sp-stat-box">
                <span className="sp-stat-label">Stage 1 初筛</span>
                <span className="sp-stat-num">{filterStats.cardFilteredCount}</span>
              </div>
              <div className="sp-stat-box">
                <span className="sp-stat-label">Stage 2 精筛</span>
                <span className="sp-stat-num">{filterStats.detailFilteredCount}</span>
              </div>
            </div>

            <section className="sp-card">
              <div className="sp-card-header">
                <strong>各规则拦截分布</strong>
                <span className="sp-sub-inline">{formatDateTime(filterStats.updatedAt)}</span>
              </div>
              <div className="sp-card-body">
                {RULE_ORDER.map((ruleId) => {
                  const hits = filterStats.hitsByRule[ruleId] ?? 0;
                  const pct = totalFiltered > 0 ? Math.round((hits / maxRuleHits) * 100) : 0;
                  return (
                    <div key={ruleId} className="sp-bar-item">
                      <div className="sp-bar-meta">
                        <span>{FILTER_RULE_LABELS[ruleId]}</span>
                        <strong>{hits}</strong>
                      </div>
                      <div className="sp-bar-track">
                        <div className="sp-bar-fill" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'io' && (
          <div className="sp-stack">
            <section className="sp-card">
              <div className="sp-card-header">
                <strong>导出规则配置</strong>
              </div>
              <div className="sp-card-body">
                <p className="sp-helper">
                  导出为带 schemaVersion 校验的 JSON，可备份或跨设备迁移规则。
                </p>
                <div className="sp-toolbar-tight">
                  <button
                    type="button"
                    className="sp-btn-primary"
                    onClick={() => void handleCopyExport()}
                  >
                    一键复制 JSON
                  </button>
                  <button
                    type="button"
                    className="sp-btn-secondary"
                    onClick={handleDownloadExport}
                  >
                    下载 .json 文件
                  </button>
                </div>
              </div>
            </section>

            <section className="sp-card">
              <div className="sp-card-header">
                <strong>导入规则配置</strong>
                <button
                  type="button"
                  className="sp-link-btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  上传文件
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  className="sp-hidden-file"
                  onChange={(e) => void handleFileUpload(e)}
                />
              </div>
              <div className="sp-card-body">
                <textarea
                  rows={6}
                  className="sp-mono"
                  placeholder="粘贴导出的 boss-apply-agent 规则 JSON..."
                  value={importJson}
                  onChange={(e) => setImportJson(e.target.value)}
                />
                <div className="sp-radio-row">
                  <label>
                    <input
                      type="radio"
                      name="importMode"
                      checked={importMode === 'merge'}
                      onChange={() => setImportMode('merge')}
                    />
                    合并去重导入
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="importMode"
                      checked={importMode === 'overwrite'}
                      onChange={() => setImportMode('overwrite')}
                    />
                    覆盖导入
                  </label>
                </div>
                {importErrors.length > 0 && (
                  <ul className="sp-error-list" role="alert">
                    {importErrors.map((err) => (
                      <li key={err}>{err}</li>
                    ))}
                  </ul>
                )}
                <button
                  type="button"
                  className="sp-btn-primary"
                  disabled={!importJson.trim()}
                  onClick={() => void handleImportSubmit()}
                >
                  校验并导入规则
                </button>
              </div>
            </section>

            <section className="sp-card">
              <div className="sp-card-header">
                <strong>恢复默认规则</strong>
                {!confirmReset ? (
                  <button
                    type="button"
                    className="sp-btn-danger-outline"
                    onClick={() => setConfirmReset(true)}
                  >
                    恢复默认
                  </button>
                ) : (
                  <div className="sp-confirm-row">
                    <button
                      type="button"
                      className="sp-btn-danger"
                      onClick={() => void handleResetDefaults()}
                    >
                      确认重置
                    </button>
                    <button
                      type="button"
                      className="sp-btn-secondary"
                      onClick={() => setConfirmReset(false)}
                    >
                      取消
                    </button>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'ai' && (
          <section className="sp-card sp-ai-placeholder">
            <h3>AI 助手（Phase 3 预留）</h3>
            <p className="sp-helper">
              当前版本已完成 <code>AsyncDetailFilterRule</code> 异步精筛槽位与消息协议预留。
            </p>
            <ul className="sp-ai-list">
              <li>基于简历与 JD 的岗位匹配度评分</li>
              <li>风险条款与外包话术语义识别</li>
              <li>个性化打招呼语草稿生成</li>
            </ul>
            <p className="sp-helper">本阶段暂不接入外部大模型调用与 API Key 配置。</p>
          </section>
        )}
      </main>
    </div>
  );
}
