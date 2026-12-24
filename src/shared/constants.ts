import type { ApplyConfig } from './types';

/** Hard security floor: random throttling delay must NEVER drop below 2000ms. */
export const MIN_DELAY_FLOOR_MS = 2000;
export const MAX_DELAY_CEILING_MS = 120_000;

export const MIN_APPLY_COUNT = 1;
export const MAX_APPLY_COUNT = 100;

export const MIN_DEDUPE_EXPIRE_DAYS = 1;
export const MAX_DEDUPE_EXPIRE_DAYS = 365;

export const MIN_CONSECUTIVE_FAILURES = 1;
export const MAX_CONSECUTIVE_FAILURES = 10;

export const MAX_LOG_ENTRIES = 30;
export const EMPTY_SCROLL_COMPLETE_THRESHOLD = 2;

export const DEFAULT_APPLY_CONFIG: ApplyConfig = {
  maxApplyCount: 20,
  minDelayMs: 4000,
  maxDelayMs: 9000,
  dryRun: false,
  dedupeExpireDays: 30,
  maxConsecutiveFailures: 3,
};

export const STORAGE_KEYS = {
  CONFIG: 'boss_apply_agent:config',
  APPLIED_RECORDS: 'boss_apply_agent:applied_records',
  PANEL_UI_STATE: 'boss_apply_agent:panel_ui_state',
  FILTER_CONFIG: 'boss_apply_agent:filter_config',
  FILTER_STATS: 'boss_apply_agent:filter_stats',
  PANEL_POSITION: 'baa_panel_position',
} as const;

export const DETAIL_FILTER_BREATH_MIN_MS = 400;
export const DETAIL_FILTER_BREATH_MAX_MS = 800;

export const SHADOW_HOST_ID = 'boss-apply-agent-shadow-host';
export const BOSS_ORIGIN = 'https://www.zhipin.com';
export const BOSS_JOB_PAGE_URL = 'https://www.zhipin.com/web/geek/job';
