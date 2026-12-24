import type { FilterConfig } from './filterTypes';

export type EngineStatus =
  | 'idle'
  | 'running'
  | 'stopping'
  | 'paused_risk'
  | 'completed'
  | 'error';

export type RiskSignalKind =
  | 'captcha'
  | 'slider'
  | 'rate_limit'
  | 'daily_limit'
  | 'login_required'
  | 'abnormal_access'
  | 'consecutive_failures'
  | 'dialog_dismiss_failed';

export interface RiskSignal {
  kind: RiskSignalKind;
  reason: string;
  matchedText?: string;
  matchedUrl?: string;
  detectedAt: number;
}

export interface JobSummary {
  jobKey: string;
  title: string;
  company: string;
  salary?: string;
  city?: string;
  jobUrl?: string;
  encryptJobId?: string;
  alreadyCommunicated: boolean;
  cardIndex: number;
}

export interface ApplyConfig {
  maxApplyCount: number;
  minDelayMs: number;
  maxDelayMs: number;
  dryRun: boolean;
  dedupeExpireDays: number;
  maxConsecutiveFailures: number;
}

export interface ApplyRecord {
  jobKey: string;
  title: string;
  company: string;
  appliedAt: number;
  jobUrl?: string;
}

export interface RunStats {
  appliedCount: number;
  skippedCount: number;
  cardFilteredCount: number;
  detailFilteredCount: number;
  filterHitsByRule: Record<string, number>;
  dryRunCount: number;
  failedCount: number;
  scannedCount: number;
  totalAppliedHistory: number;
}

export type LogLevel = 'info' | 'success' | 'warn' | 'error';

export interface LogEntry {
  id: string;
  timestamp: number;
  level: LogLevel;
  message: string;
  jobKey?: string;
}

export interface OpenDetailResult {
  matched: boolean;
  alreadyCommunicated: boolean;
  reason?: string;
  notice?: string;
}

export interface ApplyActionResult {
  status: 'applied' | 'already_communicated' | 'risk' | 'failed';
  risk?: RiskSignal;
  reason?: string;
  clicked?: boolean;
  dialogDismissFailed?: boolean;
  warningReason?: string;
}

export interface EngineSnapshot {
  status: EngineStatus;
  stats: RunStats;
  activeRisk: RiskSignal | null;
  currentJob: JobSummary | null;
  logs: LogEntry[];
  config: ApplyConfig;
  filterConfig: FilterConfig;
}
