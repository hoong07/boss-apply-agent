import type { JobDetailContext } from '../shared/filterTypes';
import type {
  ApplyActionResult,
  JobSummary,
  OpenDetailResult,
  RiskSignal,
} from '../shared/types';

export type CardHighlightMode = 'active' | 'dry-run' | 'done' | 'clear';

/**
 * 站点适配器抽象接口（方便单测 Mock，以及未来扩展其他招聘站点）。
 */
export interface SiteAdapter {
  isJobListPage(): boolean;
  scanVisibleJobs(): JobSummary[];
  openJobDetail(job: JobSummary, signal: AbortSignal): Promise<OpenDetailResult>;
  extractJobDetailContext(job: JobSummary): JobDetailContext;
  highlightJobCard(job: JobSummary, mode: CardHighlightMode): void;
  highlightDetailChatButton(mode: CardHighlightMode): void;
  clearHighlights(): void;
  markCardFiltered(job: JobSummary, shortReason: string): void;
  clearFilteredMarks(): void;
  triggerApply(job: JobSummary, signal: AbortSignal): Promise<ApplyActionResult>;
  scrollForMoreJobs(signal: AbortSignal): Promise<boolean>;
  detectRiskSignal(): RiskSignal | null;
  getDiagnostics(): string[];
}
