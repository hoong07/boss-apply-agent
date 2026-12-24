import { looksLikeHrActivityText } from '../engine/hrActivityParser';
import { sleepAbortable } from '../engine/throttler';
import { SHADOW_HOST_ID } from '../shared/constants';
import type { JobDetailContext } from '../shared/filterTypes';
import type {
  ApplyActionResult,
  JobSummary,
  OpenDetailResult,
  RiskSignal,
} from '../shared/types';
import {
  ALREADY_CHAT_TEXTS,
  BOSS_JOB_LIST_PATH_PATTERNS,
  BOSS_SELECTORS,
  GREET_SUCCESS_AUX_PAIR,
  GREET_SUCCESS_STRONG_TEXTS,
  RISK_TEXT_RULES,
  RISK_URL_RULES,
  START_CHAT_TEXTS,
  STAY_ON_PAGE_TEXTS,
} from './selectors';
import type { CardHighlightMode, SiteAdapter } from './types';

interface SavedHighlightStyle {
  outline: [string, string];
  outlineOffset: [string, string];
  boxShadow: [string, string];
}

interface SavedFilteredStyle {
  opacity: [string, string];
  position?: [string, string];
}

const FILTER_BADGE_ATTR = 'data-baa-filter-badge';

interface DetailFingerprint {
  rawTitle: string;
  title: string;
  rawCompany: string;
  company: string;
  jobId?: string;
}

const TITLE_INCLUDES_MIN_LEN = 4;
const TITLE_INCLUDES_MIN_RATIO = 0.7;
const FALLBACK_OVERLAY_MAX_TEXT_LEN = 600;
const FALLBACK_OVERLAY_MIN_Z_INDEX = 100;
const DISMISS_POLL_TIMEOUT_MS = 1000;
const DISMISS_POLL_INTERVAL_MS = 100;
const DIALOG_DISMISS_FAILED_WARNING =
  '消息已发送并已记录去重，但自动关闭「留在此页」弹窗失败，请手动关闭后继续';

export function normalizeKeyPart(value: string): string {
  return value
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

const COMPANY_ROLE_FUNDING_SUFFIX_PATTERN =
  /(?:招聘|hr|hrbp|人事|猎头|顾问|经理|主管|总监|专员|专家|负责人|合伙人|创始人|ceo|cto|coo|vp|官|助理|面试官|人才|轮|已上市|不需要融资|未融资)/i;

/**
 * 安全右锚定剥离 Boss 详情区 HR 认证行末尾的角色/融资阶段后缀。
 * 严禁使用粗糙 split('·')[0]，以保护「A·O·史密斯」「麦当劳·中国」等含中点真公司名。
 */
export function stripDetailCompanySuffix(raw: string): string {
  const normalized = (raw ?? '')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) {
    return '';
  }

  // Rule 1: spaced separator (right-anchored single trailing segment)
  const spacedMatch = normalized.match(/^(.*?)(?:\s+[·•・|｜]\s+)[^·•・|｜]+$/);
  if (spacedMatch?.[1]) {
    const left = spacedMatch[1].trim();
    if (left.replace(/\s+/g, '').length >= 2) {
      return left;
    }
  }

  // Rule 2: tight separator without spaces (conservative HR/funding suffix guard)
  const tightMatch = normalized.match(/^(.*?)([·•・|｜])([^·•・|｜]+)$/);
  if (tightMatch?.[1] && tightMatch?.[3]) {
    const left = tightMatch[1].trim();
    const tail = tightMatch[3].trim();
    if (
      left.replace(/\s+/g, '').length >= 2 &&
      COMPANY_ROLE_FUNDING_SUFFIX_PATTERN.test(tail)
    ) {
      return left;
    }
  }

  return normalized;
}

export function normalizeCompactText(value: string): string {
  return value.toLowerCase().replace(/\s+/g, '');
}

export function isTitleMatched(detailTitleText: string, expectedTitle: string): boolean {
  if (!detailTitleText || !expectedTitle) {
    return false;
  }
  if (detailTitleText === expectedTitle) {
    return true;
  }
  if (
    detailTitleText.length < TITLE_INCLUDES_MIN_LEN ||
    expectedTitle.length < TITLE_INCLUDES_MIN_LEN
  ) {
    return false;
  }
  if (
    !detailTitleText.includes(expectedTitle) &&
    !expectedTitle.includes(detailTitleText)
  ) {
    return false;
  }
  const shorter = Math.min(detailTitleText.length, expectedTitle.length);
  const longer = Math.max(detailTitleText.length, expectedTitle.length);
  return shorter / longer >= TITLE_INCLUDES_MIN_RATIO;
}

export function isCompanyMatched(detailCompanyText: string, expectedCompany: string): boolean {
  const cleanedDetail = normalizeKeyPart(stripDetailCompanySuffix(detailCompanyText));
  const normalizedExpected = normalizeKeyPart(expectedCompany);
  if (!cleanedDetail || !normalizedExpected) {
    return false;
  }
  if (cleanedDetail === normalizedExpected) {
    return true;
  }
  if (cleanedDetail.length < 2 || normalizedExpected.length < 2) {
    return false;
  }
  return (
    cleanedDetail.includes(normalizedExpected) || normalizedExpected.includes(cleanedDetail)
  );
}

export function extractJobIdFromUrl(url?: string | null): string | undefined {
  if (!url) {
    return undefined;
  }
  const detailMatch = url.match(/\/job_detail\/([^/?#.]+)(?:\.html)?/i);
  if (detailMatch?.[1]) {
    return detailMatch[1];
  }
  try {
    const parsed = new URL(url, 'https://www.zhipin.com');
    const candidate =
      parsed.searchParams.get('encryptJobId') ??
      parsed.searchParams.get('jobId') ??
      parsed.searchParams.get('jid');
    if (candidate) {
      return candidate;
    }
  } catch {
    // Ignore malformed relative hrefs
  }
  return undefined;
}

export function extractJobKey(input: {
  encryptJobId?: string | null;
  jobUrl?: string | null;
  title: string;
  company: string;
}): string {
  const directId = input.encryptJobId?.trim();
  if (directId) {
    return `boss:${directId}`;
  }
  const urlId = extractJobIdFromUrl(input.jobUrl);
  if (urlId) {
    return `boss:${urlId}`;
  }
  return `${normalizeKeyPart(input.title)}::${normalizeKeyPart(input.company)}`;
}

function isInsideExtensionHost(el: Element): boolean {
  return el.id === SHADOW_HOST_ID || Boolean(el.closest(`#${SHADOW_HOST_ID}`));
}

function queryFirst(root: ParentNode, selectors: readonly string[]): HTMLElement | null {
  for (const selector of selectors) {
    const found = root.querySelector<HTMLElement>(selector);
    if (found) {
      return found;
    }
  }
  return null;
}

function queryFirstVisible(root: ParentNode, selectors: readonly string[]): HTMLElement | null {
  for (const selector of selectors) {
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(selector));
    for (const node of nodes) {
      if (isElementVisible(node)) {
        return node;
      }
    }
  }
  return null;
}

function queryFirstVisibleContainer(
  root: ParentNode,
  selectors: readonly string[],
): HTMLElement | null {
  for (const selector of selectors) {
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(selector));
    for (const node of nodes) {
      if (isDialogContainerVisible(node)) {
        return node;
      }
    }
  }
  return null;
}

function queryAllFirstMatch(root: ParentNode, selectors: readonly string[]): HTMLElement[] {
  for (const selector of selectors) {
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(selector));
    if (nodes.length > 0) {
      return nodes;
    }
  }
  return [];
}

function queryAllUnique(root: ParentNode, selectors: readonly string[]): HTMLElement[] {
  const unique = new Set<HTMLElement>();
  for (const selector of selectors) {
    const nodes = root.querySelectorAll<HTMLElement>(selector);
    for (const node of nodes) {
      if (!isInsideExtensionHost(node)) {
        unique.add(node);
      }
    }
  }
  return Array.from(unique);
}

function isStyleHidden(el: HTMLElement): boolean {
  for (let cur: HTMLElement | null = el; cur; cur = cur.parentElement) {
    if (cur.hidden) {
      return true;
    }
    const style = window.getComputedStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return true;
    }
    const opacity = Number.parseFloat(style.opacity || '1');
    if (Number.isFinite(opacity) && opacity <= 0) {
      return true;
    }
  }
  return false;
}

function isElementVisible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) {
    return false;
  }
  if (isStyleHidden(el)) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/**
 * 弹窗与容器级可见性判定：
 * - 严禁依赖 offsetParent（防止误杀 position: fixed 弹窗）
 * - 支持外层 wrapper 为 0 高度但内部含 position: fixed 可见内容节点的真实弹窗结构
 */
export function isDialogContainerVisible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) {
    return false;
  }
  if (isStyleHidden(el)) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    return true;
  }
  const descendants = el.querySelectorAll<HTMLElement>('*');
  for (const child of descendants) {
    if (isStyleHidden(child)) {
      continue;
    }
    const childRect = child.getBoundingClientRect();
    if (childRect.width > 0 && childRect.height > 0 && readText(child).length > 0) {
      return true;
    }
  }
  return false;
}

function readText(el: Element | null | undefined): string {
  return (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function hasAnyKeyword(text: string, keywords: readonly string[]): string | undefined {
  for (const kw of keywords) {
    if (text.includes(kw)) {
      return kw;
    }
  }
  return undefined;
}

function hasNormalizedKeyword(text: string, keywords: readonly string[]): string | undefined {
  const compact = normalizeCompactText(text);
  for (const kw of keywords) {
    if (compact.includes(normalizeCompactText(kw))) {
      return kw;
    }
  }
  return undefined;
}

function matchRiskRule(text: string): {
  rule: (typeof RISK_TEXT_RULES)[number];
  matched: string;
} | null {
  for (const rule of RISK_TEXT_RULES) {
    const matched = hasNormalizedKeyword(text, rule.keywords);
    if (matched) {
      return { rule, matched };
    }
  }
  return null;
}

export function isGreetSuccessText(text: string): boolean {
  if (!text) {
    return false;
  }
  if (matchRiskRule(text)) {
    return false;
  }
  if (hasNormalizedKeyword(text, GREET_SUCCESS_STRONG_TEXTS)) {
    return true;
  }
  const compact = normalizeCompactText(text);
  return GREET_SUCCESS_AUX_PAIR.every((kw) => compact.includes(normalizeCompactText(kw)));
}

function describeElementBrief(el: HTMLElement): string {
  const tag = el.tagName.toLowerCase();
  const classes =
    typeof el.className === 'string'
      ? el.className
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
      : [];
  return classes.length > 0 ? `${tag}.${classes.join('.')}` : tag;
}

function readJobIdFromAttrs(el: Element | null | undefined): string | undefined {
  if (!el) {
    return undefined;
  }
  const direct =
    el.getAttribute('data-jid')?.trim() ||
    el.getAttribute('data-jobid')?.trim() ||
    el.getAttribute('data-job-id')?.trim() ||
    el.getAttribute('data-encrypt-job-id')?.trim();
  if (direct) {
    return direct;
  }
  const urlCandidate =
    el.getAttribute('href') ||
    el.getAttribute('data-url') ||
    el.getAttribute('redirect-url');
  return extractJobIdFromUrl(urlCandidate);
}

function readDetailJobId(container: HTMLElement): string | undefined {
  const fromContainer = readJobIdFromAttrs(container);
  if (fromContainer) {
    return fromContainer;
  }

  const idNode = container.querySelector<HTMLElement>(
    '[data-jid], [data-jobid], [data-job-id], [data-encrypt-job-id]',
  );
  const fromIdNode = readJobIdFromAttrs(idNode);
  if (fromIdNode) {
    return fromIdNode;
  }

  const detailLinks = queryAllUnique(container, BOSS_SELECTORS.detailJobLink);
  for (const linkEl of detailLinks) {
    const fromLink = readJobIdFromAttrs(linkEl);
    if (fromLink) {
      return fromLink;
    }
  }

  const chatBtns = queryAllUnique(container, BOSS_SELECTORS.detailChatButton);
  for (const btn of chatBtns) {
    const fromBtn = readJobIdFromAttrs(btn);
    if (fromBtn) {
      return fromBtn;
    }
  }

  if (typeof window !== 'undefined' && window.location.search) {
    return extractJobIdFromUrl(window.location.href);
  }
  return undefined;
}

function readDetailFingerprint(container: HTMLElement | null): DetailFingerprint {
  if (!container) {
    return { rawTitle: '', title: '', rawCompany: '', company: '' };
  }
  const rawTitle = readText(queryFirst(container, BOSS_SELECTORS.detailTitle));
  const rawCompany = readText(queryFirst(container, BOSS_SELECTORS.detailCompany));
  const strippedCompany = stripDetailCompanySuffix(rawCompany);
  const jobId = readDetailJobId(container);

  return {
    rawTitle,
    title: normalizeKeyPart(rawTitle),
    rawCompany,
    company: normalizeKeyPart(strippedCompany),
    jobId: jobId || undefined,
  };
}

export class BossAdapter implements SiteAdapter {
  private readonly cardElementMap = new Map<string, HTMLElement>();
  private readonly originalStyles = new WeakMap<HTMLElement, SavedHighlightStyle>();
  private readonly originalFilteredStyles = new WeakMap<HTMLElement, SavedFilteredStyle>();
  private readonly highlightedCards = new Set<HTMLElement>();
  private readonly filteredCards = new Set<HTMLElement>();
  private highlightedChatBtn: HTMLElement | null = null;

  constructor(private readonly now: () => number = () => Date.now()) {}

  isJobListPage(): boolean {
    if (typeof window === 'undefined') {
      return false;
    }
    const { hostname, pathname } = window.location;
    if (!hostname.endsWith('zhipin.com')) {
      return false;
    }
    if (BOSS_JOB_LIST_PATH_PATTERNS.some((pattern) => pattern.test(pathname))) {
      return true;
    }
    return queryAllFirstMatch(document, BOSS_SELECTORS.jobCard).length > 0;
  }

  scanVisibleJobs(): JobSummary[] {
    const cards = queryAllFirstMatch(document, BOSS_SELECTORS.jobCard);
    const results: JobSummary[] = [];

    cards.forEach((card, cardIndex) => {
      const titleEl = queryFirst(card, BOSS_SELECTORS.jobTitle);
      const companyEl = queryFirst(card, BOSS_SELECTORS.companyName);
      const title = readText(titleEl);
      const company = readText(companyEl) || '未知公司';
      if (!title) {
        return;
      }

      const linkEl = queryFirst(card, BOSS_SELECTORS.jobLink) as HTMLAnchorElement | null;
      const href = linkEl?.getAttribute('href') ?? undefined;
      const jobUrl = href ? new URL(href, window.location.origin).toString() : undefined;

      const encryptJobId =
        card.getAttribute('data-jid')?.trim() ||
        card.getAttribute('data-jobid')?.trim() ||
        card.getAttribute('data-job-id')?.trim() ||
        card.getAttribute('data-encrypt-job-id')?.trim() ||
        linkEl?.getAttribute('data-jid')?.trim() ||
        linkEl?.getAttribute('data-jobid')?.trim() ||
        extractJobIdFromUrl(href);

      const jobKey = extractJobKey({
        encryptJobId,
        jobUrl,
        title,
        company,
      });

      const chatBtn = this.findCardChatButton(card);
      const btnText = readText(chatBtn);
      const alreadyCommunicated = Boolean(hasAnyKeyword(btnText, ALREADY_CHAT_TEXTS));

      this.cardElementMap.set(jobKey, card);
      results.push({
        jobKey,
        title,
        company,
        salary:
          readText(queryFirst(card, BOSS_SELECTORS.cardSalary)) ||
          readText(queryFirst(card, BOSS_SELECTORS.salary)) ||
          undefined,
        city: readText(queryFirst(card, BOSS_SELECTORS.city)) || undefined,
        jobUrl,
        encryptJobId: encryptJobId || undefined,
        alreadyCommunicated,
        cardIndex,
      });
    });

    return results;
  }

  async openJobDetail(job: JobSummary, signal: AbortSignal): Promise<OpenDetailResult> {
    this.highlightDetailChatButton('clear');

    const card = this.cardElementMap.get(job.jobKey);
    if (!card || !document.contains(card)) {
      return { matched: false, alreadyCommunicated: false, reason: '未找到对应职位卡片节点' };
    }

    const prevFingerprint = readDetailFingerprint(this.findDetailContainer());

    if (typeof card.scrollIntoView === 'function') {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    this.highlightJobCard(job, 'active');

    const clickable =
      queryFirst(card, BOSS_SELECTORS.jobTitle) ??
      queryFirst(card, BOSS_SELECTORS.jobLink) ??
      card;
    clickable.click();

    const deadline = this.now() + 4500;
    const expectedTitle = normalizeKeyPart(job.title);
    const expectedCompany = normalizeKeyPart(job.company);
    const hasExpectedCompany = Boolean(expectedCompany) && job.company.trim() !== '未知公司';
    const expectedJobId = job.encryptJobId?.trim() || extractJobIdFromUrl(job.jobUrl);

    const prevHasSameTitleDiffIdentity =
      isTitleMatched(prevFingerprint.title, expectedTitle) &&
      ((hasExpectedCompany &&
        Boolean(prevFingerprint.company) &&
        !isCompanyMatched(prevFingerprint.company, expectedCompany)) ||
        (Boolean(expectedJobId) &&
          Boolean(prevFingerprint.jobId) &&
          prevFingerprint.jobId !== expectedJobId));

    let lastDiagnostic = '未找到职位详情容器';

    while (this.now() < deadline) {
      if (signal.aborted) {
        return { matched: false, alreadyCommunicated: false, reason: '操作已中止' };
      }

      const detailContainer = this.findDetailContainer();
      if (!detailContainer) {
        lastDiagnostic = '未找到职位详情容器';
      } else {
        const current = readDetailFingerprint(detailContainer);
        const detailBtn = this.findDetailChatButton(detailContainer);

        const titleMatches = isTitleMatched(current.title, expectedTitle);
        const hasBothIds = Boolean(expectedJobId && current.jobId);
        const jobIdConflict = hasBothIds && current.jobId !== expectedJobId;
        const jobIdStrictMatch = hasBothIds && current.jobId === expectedJobId;
        const companyMatches =
          !hasExpectedCompany ||
          !current.company ||
          isCompanyMatched(current.company, expectedCompany);

        const titleChanged =
          !prevFingerprint.title || !isTitleMatched(prevFingerprint.title, expectedTitle);
        const companyChanged =
          !prevFingerprint.company || current.company !== prevFingerprint.company;

        let identitySwitched = true;
        if (prevHasSameTitleDiffIdentity) {
          const switchedByJobId = jobIdStrictMatch;
          const switchedByCompany = Boolean(
            hasExpectedCompany &&
              current.company &&
              isCompanyMatched(current.company, expectedCompany),
          );
          identitySwitched = switchedByJobId || switchedByCompany;
        }

        if (titleMatches && detailBtn && !jobIdConflict) {
          const alreadyCommunicated = Boolean(hasAnyKeyword(readText(detailBtn), ALREADY_CHAT_TEXTS));

          // Tier 1: Both job IDs exist and strictly match -> accept even for agency/subsidiary names
          if (jobIdStrictMatch) {
            const notice =
              hasExpectedCompany && current.company && !companyMatches
                ? `详情匹配提示（已由职位 ID 确认代招/主体差异）：左卡「${job.company}」vs 右侧「${current.rawCompany}」`
                : undefined;
            return { matched: true, alreadyCommunicated, notice };
          }

          // Tier 2: Suffix-stripped company matches (or graceful degradation when company unavailable) and not stale same-title residue
          if (companyMatches && identitySwitched) {
            return { matched: true, alreadyCommunicated };
          }

          // Tier 3 (Option A1): No dual-ID check available, but title (>=4 chars) & company both switched from a different previous job
          if (
            !hasBothIds &&
            !prevHasSameTitleDiffIdentity &&
            expectedTitle.length >= TITLE_INCLUDES_MIN_LEN &&
            titleChanged &&
            companyChanged &&
            hasExpectedCompany &&
            Boolean(current.company) &&
            !companyMatches
          ) {
            return {
              matched: true,
              alreadyCommunicated,
              notice: `详情匹配提示（无职位 ID，已由异名切换指纹确认代招/主体差异）：左卡「${job.company}」vs 右侧「${current.rawCompany}」`,
            };
          }
        }

        const diagContext = `去后缀:「${current.company || '空'}」，ID(期望:${expectedJobId || '无'}/实际:${current.jobId || '无'})，标题变化:${titleChanged ? '是' : '否'}，公司变化:${companyChanged ? '是' : '否'}`;

        if (!detailBtn) {
          lastDiagnostic = this.buildMissingChatButtonDiagnostic(detailContainer, current.rawTitle);
        } else if (!titleMatches) {
          lastDiagnostic = `标题失配（期望「${job.title}」，实际「${current.rawTitle || '空'}」，${diagContext}）`;
        } else if (jobIdConflict) {
          lastDiagnostic = `职位ID失配（期望「${expectedJobId}」，实际「${current.jobId || '空'}」，${diagContext}）`;
        } else if (!companyMatches || !identitySwitched) {
          lastDiagnostic = `公司名或职位标识失配（期望「${job.company}」，实际「${current.rawCompany || '空'}」，${diagContext}）`;
        }
      }

      await sleepAbortable(180, signal);
    }

    return {
      matched: false,
      alreadyCommunicated: false,
      reason: `等待职位详情面板匹配超时（${lastDiagnostic}）`,
    };
  }

  highlightJobCard(job: JobSummary, mode: CardHighlightMode): void {
    const card = this.cardElementMap.get(job.jobKey);
    if (!card || !document.contains(card)) {
      return;
    }

    if (mode === 'clear') {
      this.restoreElementStyle(card);
      this.highlightedCards.delete(card);
      return;
    }

    const colorMap: Record<Exclude<CardHighlightMode, 'clear'>, string> = {
      active: '#0ea5e9',
      'dry-run': '#f59e0b',
      done: '#10b981',
    };
    const color = colorMap[mode];
    this.saveOriginalStyle(card);
    card.style.setProperty('outline', `2px solid ${color}`, 'important');
    card.style.setProperty('outline-offset', '-2px', 'important');
    card.style.setProperty('box-shadow', `0 0 0 4px ${color}26`, 'important');
    this.highlightedCards.add(card);
  }

  highlightDetailChatButton(mode: CardHighlightMode): void {
    if (this.highlightedChatBtn) {
      this.restoreElementStyle(this.highlightedChatBtn);
      this.highlightedChatBtn = null;
    }

    if (mode === 'clear') {
      return;
    }

    const detailContainer = this.findDetailContainer();
    if (!detailContainer) {
      return;
    }

    const button = this.findDetailChatButton(detailContainer);
    if (!button) {
      return;
    }

    const styleMap: Record<
      Exclude<CardHighlightMode, 'clear'>,
      { color: string; shadow: string }
    > = {
      active: { color: '#0ea5e9', shadow: '0 0 0 4px rgba(14, 165, 233, 0.32)' },
      'dry-run': { color: '#f59e0b', shadow: '0 0 0 4px rgba(245, 158, 11, 0.35)' },
      done: { color: '#10b981', shadow: '0 0 0 4px rgba(16, 185, 129, 0.32)' },
    };
    const { color, shadow } = styleMap[mode];
    this.saveOriginalStyle(button);
    button.style.setProperty('outline', `2px solid ${color}`, 'important');
    button.style.setProperty('outline-offset', '2px', 'important');
    button.style.setProperty('box-shadow', shadow, 'important');
    this.highlightedChatBtn = button;
  }

  clearHighlights(): void {
    for (const card of this.highlightedCards) {
      this.restoreElementStyle(card);
    }
    this.highlightedCards.clear();
    this.highlightDetailChatButton('clear');
  }

  extractJobDetailContext(_job: JobSummary): JobDetailContext {
    try {
      const detailContainer = this.findDetailContainer();
      if (!detailContainer) {
        return {};
      }

      let hrActiveText = readText(queryFirst(detailContainer, BOSS_SELECTORS.detailHrActive));
      if (!hrActiveText) {
        const bossInfoArea =
          queryFirst(detailContainer, BOSS_SELECTORS.detailBossInfo) ?? detailContainer;
        const leafNodes = bossInfoArea.querySelectorAll<HTMLElement>('span, em, i, p, div');
        for (const node of leafNodes) {
          if (node.children.length > 0) {
            continue;
          }
          const text = readText(node);
          if (text && text.length <= 20 && looksLikeHrActivityText(text)) {
            hrActiveText = text;
            break;
          }
        }
      }

      const description = readText(queryFirst(detailContainer, BOSS_SELECTORS.detailDescription));

      return {
        hrActiveText: hrActiveText || undefined,
        description: description || undefined,
      };
    } catch {
      return {};
    }
  }

  markCardFiltered(job: JobSummary, shortReason: string): void {
    const card = this.cardElementMap.get(job.jobKey);
    if (!card || !document.contains(card)) {
      return;
    }

    const saved = this.originalFilteredStyles.get(card) ?? {
      opacity: [card.style.getPropertyValue('opacity'), card.style.getPropertyPriority('opacity')],
    };

    // Light visual hint only — NEVER hide card with display: none
    card.style.setProperty('opacity', '0.55');

    let badge = card.querySelector<HTMLElement>(`[${FILTER_BADGE_ATTR}="1"]`);
    if (!badge) {
      badge = document.createElement('div');
      badge.setAttribute(FILTER_BADGE_ATTR, '1');
      badge.style.setProperty('display', 'flex');
      badge.style.setProperty('align-items', 'center');
      badge.style.setProperty('max-width', '100%');
      badge.style.setProperty('box-sizing', 'border-box');
      badge.style.setProperty('margin-top', '8px');
      badge.style.setProperty('padding', '3px 8px');
      badge.style.setProperty('border-radius', '6px');
      badge.style.setProperty('font-size', '11px');
      badge.style.setProperty('font-weight', '600');
      badge.style.setProperty('line-height', '1.35');
      badge.style.setProperty('background', '#fef3c7');
      badge.style.setProperty('color', '#78350f');
      badge.style.setProperty('border', '1px solid #f59e0b');
      badge.style.setProperty('pointer-events', 'none');
      badge.style.setProperty('overflow', 'hidden');
      badge.style.setProperty('text-overflow', 'ellipsis');
      badge.style.setProperty('white-space', 'nowrap');

      const cardStyle = window.getComputedStyle(card);
      const isHorizontalFlex =
        (cardStyle.display === 'flex' || cardStyle.display === 'inline-flex') &&
        cardStyle.flexDirection.startsWith('row');

      if (isHorizontalFlex) {
        if (cardStyle.flexWrap === 'wrap') {
          badge.style.setProperty('flex', '0 0 100%');
          badge.style.setProperty('width', '100%');
          card.appendChild(badge);
        } else {
          const verticalColumn = this.findVerticalColumnInCard(card);
          if (verticalColumn) {
            verticalColumn.appendChild(badge);
          } else {
            if (!saved.position) {
              saved.position = [
                card.style.getPropertyValue('position'),
                card.style.getPropertyPriority('position'),
              ];
            }
            if (cardStyle.position === 'static') {
              card.style.setProperty('position', 'relative');
            }
            badge.style.setProperty('position', 'absolute');
            badge.style.setProperty('top', '4px');
            badge.style.setProperty('left', '8px');
            badge.style.setProperty('z-index', '2');
            badge.style.setProperty('margin-top', '0');
            badge.style.setProperty('max-width', 'calc(100% - 16px)');
            card.appendChild(badge);
          }
        }
      } else {
        card.appendChild(badge);
      }
    }

    this.originalFilteredStyles.set(card, saved);
    const cleanReason = (shortReason || '已拦截').slice(0, 18);
    badge.textContent = `已过滤 · ${cleanReason}`;
    this.filteredCards.add(card);
  }

  private findVerticalColumnInCard(card: HTMLElement): HTMLElement | null {
    const preferred = card.querySelector<HTMLElement>('.job-card-left');
    if (preferred && this.isSafeVerticalContainer(preferred)) {
      return preferred;
    }

    for (const child of Array.from(card.children)) {
      if (!(child instanceof HTMLElement)) {
        continue;
      }
      if (child.getAttribute(FILTER_BADGE_ATTR) === '1') {
        continue;
      }
      if (this.isSafeVerticalContainer(child)) {
        return child;
      }
    }

    return null;
  }

  private isSafeVerticalContainer(el: HTMLElement): boolean {
    if (
      el.matches(
        '.job-name, .salary, .job-salary, .company-name, button, [class*="btn"], [class*="chat"]',
      )
    ) {
      return false;
    }
    const style = window.getComputedStyle(el);
    const isRowFlex =
      (style.display === 'flex' || style.display === 'inline-flex') &&
      style.flexDirection.startsWith('row');
    return !isRowFlex;
  }

  clearFilteredMarks(): void {
    for (const card of this.filteredCards) {
      const badges = card.querySelectorAll(`[${FILTER_BADGE_ATTR}="1"]`);
      for (const badge of badges) {
        badge.remove();
      }

      const saved = this.originalFilteredStyles.get(card);
      if (saved) {
        const restoreProp = (name: string, [value, priority]: [string, string]) => {
          if (value) {
            card.style.setProperty(name, value, priority);
          } else {
            card.style.removeProperty(name);
          }
        };
        restoreProp('opacity', saved.opacity);
        if (saved.position) {
          restoreProp('position', saved.position);
        }
        this.originalFilteredStyles.delete(card);
      } else {
        card.style.removeProperty('opacity');
      }
    }
    this.filteredCards.clear();

    // Defensive cleanup for any orphaned badge inside document
    const orphanBadges = document.querySelectorAll(`[${FILTER_BADGE_ATTR}="1"]`);
    for (const badge of orphanBadges) {
      badge.remove();
    }
  }

  async triggerApply(job: JobSummary, signal: AbortSignal): Promise<ApplyActionResult> {
    const preRisk = this.detectRiskSignal();
    if (preRisk) {
      return { status: 'risk', risk: preRisk, clicked: false };
    }

    // Policy 1: Pre-clean any residual greet-success dialog before clicking current job
    const residualDialogs = this.findVisibleGreetSuccessDialogs();
    if (residualDialogs.length > 0) {
      const cleaned = await this.dismissGreetSuccessDialog(signal, residualDialogs);
      if (signal.aborted) {
        return { status: 'failed', reason: '操作已中止', clicked: false };
      }
      if (!cleaned) {
        return {
          status: 'failed',
          clicked: false,
          reason: '残留发送成功弹窗关闭失败，已中止本条投递',
        };
      }
    }

    const detailContainer = this.findDetailContainer();
    if (!detailContainer) {
      return {
        status: 'failed',
        clicked: false,
        reason: `未找到职位详情容器（职位：${job.title}）`,
      };
    }

    const button = this.findDetailChatButton(detailContainer);
    if (!button) {
      return {
        status: 'failed',
        clicked: false,
        reason: `未找到「立即沟通」按钮（职位：${job.title}）`,
      };
    }

    const beforeText = readText(button);
    if (hasAnyKeyword(beforeText, ALREADY_CHAT_TEXTS)) {
      return { status: 'already_communicated', clicked: false };
    }

    const preExistingDialogs = new Set(this.findVisibleGreetSuccessDialogs());

    button.click();

    const deadline = this.now() + 5000;
    while (this.now() < deadline) {
      if (signal.aborted) {
        return { status: 'failed', clicked: true, reason: '操作已中止' };
      }

      const risk = this.detectRiskSignal();
      if (risk) {
        return { status: 'risk', risk, clicked: true };
      }

      const currentContainer = this.findDetailContainer();
      const latestBtn = currentContainer ? this.findDetailChatButton(currentContainer) : null;
      const latestText = readText(latestBtn);

      const newSuccessDialogs = this.findVisibleGreetSuccessDialogs().filter(
        (dialog) => !preExistingDialogs.has(dialog),
      );

      if (hasAnyKeyword(latestText, ALREADY_CHAT_TEXTS)) {
        if (newSuccessDialogs.length > 0) {
          const dismissed = await this.dismissGreetSuccessDialog(signal, newSuccessDialogs);
          if (!dismissed) {
            return {
              status: 'applied',
              clicked: true,
              dialogDismissFailed: true,
              warningReason: DIALOG_DISMISS_FAILED_WARNING,
            };
          }
        }
        return { status: 'applied', clicked: true };
      }

      if (newSuccessDialogs.length > 0) {
        const dismissed = await this.dismissGreetSuccessDialog(signal, newSuccessDialogs);
        if (!dismissed) {
          return {
            status: 'applied',
            clicked: true,
            dialogDismissFailed: true,
            warningReason: DIALOG_DISMISS_FAILED_WARNING,
          };
        }
        return { status: 'applied', clicked: true };
      }

      await sleepAbortable(200, signal);
    }

    const postRisk = this.detectRiskSignal();
    if (postRisk) {
      return { status: 'risk', risk: postRisk, clicked: true };
    }

    const timeoutDiag = this.buildApplyTimeoutDiagnostic();
    return {
      status: 'failed',
      clicked: true,
      reason: `点击「立即沟通」后未检测到沟通成功状态切换（${timeoutDiag}）`,
    };
  }

  async scrollForMoreJobs(signal: AbortSignal): Promise<boolean> {
    const beforeCount = queryAllFirstMatch(document, BOSS_SELECTORS.jobCard).length;
    const container = queryFirst(document, BOSS_SELECTORS.listScrollContainer);

    if (container && container.scrollHeight > container.clientHeight + 20) {
      container.scrollBy({ top: Math.max(container.clientHeight * 0.85, 500), behavior: 'smooth' });
    } else {
      window.scrollBy({ top: Math.max(window.innerHeight * 0.85, 650), behavior: 'smooth' });
    }

    await sleepAbortable(1500, signal);
    const afterCount = queryAllFirstMatch(document, BOSS_SELECTORS.jobCard).length;
    return afterCount > beforeCount;
  }

  detectRiskSignal(): RiskSignal | null {
    if (typeof window === 'undefined') {
      return null;
    }

    const currentUrl = window.location.href;
    for (const rule of RISK_URL_RULES) {
      if (currentUrl.includes(rule.keyword)) {
        return {
          kind: rule.kind,
          reason: rule.reason,
          matchedUrl: currentUrl,
          detectedAt: this.now(),
        };
      }
    }

    const dialogs = queryAllUnique(document, BOSS_SELECTORS.dialogContainers);
    for (const dialog of dialogs) {
      if (!isDialogContainerVisible(dialog)) {
        continue;
      }
      const text = readText(dialog);
      if (!text) {
        continue;
      }
      const hit = matchRiskRule(text);
      if (hit) {
        return {
          kind: hit.rule.kind,
          reason: hit.rule.reason,
          matchedText: hit.matched,
          detectedAt: this.now(),
        };
      }
    }

    return null;
  }

  getDiagnostics(): string[] {
    const notes: string[] = [];
    if (queryAllFirstMatch(document, BOSS_SELECTORS.jobCard).length === 0) {
      notes.push('未匹配到职位卡片选择器，请确认位于 Boss 直聘职位列表页或更新 selectors.ts');
    }
    if (!this.findDetailContainer()) {
      notes.push('当前未检测到右侧职位详情容器节点');
    }
    return notes;
  }

  private findDetailContainer(): HTMLElement | null {
    return queryFirstVisibleContainer(document, BOSS_SELECTORS.detailContainer);
  }

  private saveOriginalStyle(el: HTMLElement): void {
    if (this.originalStyles.has(el)) {
      return;
    }
    this.originalStyles.set(el, {
      outline: [el.style.getPropertyValue('outline'), el.style.getPropertyPriority('outline')],
      outlineOffset: [
        el.style.getPropertyValue('outline-offset'),
        el.style.getPropertyPriority('outline-offset'),
      ],
      boxShadow: [
        el.style.getPropertyValue('box-shadow'),
        el.style.getPropertyPriority('box-shadow'),
      ],
    });
  }

  private restoreElementStyle(el: HTMLElement): void {
    const saved = this.originalStyles.get(el);
    if (!saved) {
      el.style.removeProperty('outline');
      el.style.removeProperty('outline-offset');
      el.style.removeProperty('box-shadow');
      return;
    }

    const restoreProp = (name: string, [value, priority]: [string, string]) => {
      if (value) {
        el.style.setProperty(name, value, priority);
      } else {
        el.style.removeProperty(name);
      }
    };

    restoreProp('outline', saved.outline);
    restoreProp('outline-offset', saved.outlineOffset);
    restoreProp('box-shadow', saved.boxShadow);
    this.originalStyles.delete(el);
  }

  private findCardChatButton(card: HTMLElement): HTMLElement | null {
    const direct = queryFirst(card, BOSS_SELECTORS.cardChatButton);
    if (direct) {
      return direct;
    }
    return this.findButtonByText(card, [...START_CHAT_TEXTS, ...ALREADY_CHAT_TEXTS], false);
  }

  private findDetailChatButton(scope: ParentNode): HTMLElement | null {
    const direct = queryFirstVisible(scope, BOSS_SELECTORS.detailChatButton);
    if (direct) {
      return direct;
    }
    return this.findButtonByText(scope, [...START_CHAT_TEXTS, ...ALREADY_CHAT_TEXTS], true);
  }

  private findButtonByText(
    scope: ParentNode,
    texts: readonly string[],
    requireVisible: boolean,
  ): HTMLElement | null {
    const candidates = Array.from(
      scope.querySelectorAll<HTMLElement>(
        'a, button, [role="button"], [class*="btn"], [class*="chat"]',
      ),
    );
    const matched: HTMLElement[] = [];

    for (const el of candidates) {
      if (requireVisible && !isElementVisible(el)) {
        continue;
      }
      const text = readText(el);
      if (!text || text.length > 24) {
        continue;
      }
      if (hasNormalizedKeyword(text, texts)) {
        matched.push(el);
      }
    }

    if (matched.length === 0) {
      return null;
    }
    // Prefer innermost clickable element over outer wrapper containers
    const innermost = matched.find(
      (candidate) => !matched.some((other) => other !== candidate && candidate.contains(other)),
    );
    return innermost ?? matched[0];
  }

  private findVisibleGreetSuccessDialogs(): HTMLElement[] {
    const knownDialogs = queryAllUnique(document, BOSS_SELECTORS.dialogContainers);
    const matchedKnown: HTMLElement[] = [];

    for (const dialog of knownDialogs) {
      if (!isDialogContainerVisible(dialog)) {
        continue;
      }
      const text = readText(dialog);
      if (isGreetSuccessText(text)) {
        matchedKnown.push(dialog);
      }
    }

    if (matchedKnown.length > 0) {
      // Keep outermost matching dialog root so nested .dialog-wrap > .greet-boss-dialog is handled once
      return matchedKnown.filter(
        (candidate) =>
          !matchedKnown.some((other) => other !== candidate && other.contains(candidate)),
      );
    }

    // Bounded fixed/sticky overlay fallback (never scans full document.body text)
    if (!document.body) {
      return [];
    }
    const overlayCandidates: HTMLElement[] = [];
    const allNodes = document.body.querySelectorAll<HTMLElement>('*');
    for (const el of allNodes) {
      if (isInsideExtensionHost(el)) {
        continue;
      }
      const style = window.getComputedStyle(el);
      if (style.position !== 'fixed' && style.position !== 'sticky') {
        continue;
      }
      const zIndex = Number.parseInt(style.zIndex, 10);
      if (!Number.isFinite(zIndex) || zIndex < FALLBACK_OVERLAY_MIN_Z_INDEX) {
        continue;
      }
      if (!isDialogContainerVisible(el)) {
        continue;
      }
      const text = readText(el);
      if (text.length === 0 || text.length >= FALLBACK_OVERLAY_MAX_TEXT_LEN) {
        continue;
      }
      if (isGreetSuccessText(text)) {
        overlayCandidates.push(el);
      }
    }

    // Keep minimal (innermost) popup container nodes
    return overlayCandidates.filter(
      (candidate) =>
        !overlayCandidates.some((other) => other !== candidate && candidate.contains(other)),
    );
  }

  private findStayButtonInDialog(dialog: HTMLElement): HTMLElement | null {
    const candidates = Array.from(
      dialog.querySelectorAll<HTMLElement>('a, button, [role="button"], span, div'),
    );

    const eligible: Array<{ el: HTMLElement; compact: string }> = [];
    for (const el of candidates) {
      if (!isElementVisible(el)) {
        continue;
      }
      const text = readText(el);
      if (!text || text.length > 24) {
        continue;
      }
      const compact = normalizeCompactText(text);
      // Hard exclusion: NEVER click "继续沟通" (would jump away to chat page)
      if (compact.includes('继续沟通')) {
        continue;
      }
      if (hasNormalizedKeyword(text, STAY_ON_PAGE_TEXTS)) {
        eligible.push({ el, compact });
      }
    }

    const pickInnermost = (items: Array<{ el: HTMLElement; compact: string }>): HTMLElement | null => {
      if (items.length === 0) {
        return null;
      }
      const hit = items.find(
        (item) => !items.some((other) => other.el !== item.el && item.el.contains(other.el)),
      );
      return (hit ?? items[0]).el;
    };

    const exactStay = pickInnermost(eligible.filter((item) => item.compact === '留在此页'));
    if (exactStay) {
      return exactStay;
    }

    const exactKnown = pickInnermost(
      eligible.filter((item) =>
        STAY_ON_PAGE_TEXTS.some((kw) => item.compact === normalizeCompactText(kw)),
      ),
    );
    if (exactKnown) {
      return exactKnown;
    }

    const partialKnown = pickInnermost(eligible);
    if (partialKnown) {
      return partialKnown;
    }

    const fallbackSelectors = queryAllUnique(dialog, BOSS_SELECTORS.dialogStayButtons);
    for (const btn of fallbackSelectors) {
      if (!isElementVisible(btn)) {
        continue;
      }
      const compact = normalizeCompactText(readText(btn));
      if (compact.includes('继续沟通')) {
        continue;
      }
      return btn;
    }

    return null;
  }

  private async dismissGreetSuccessDialog(
    signal?: AbortSignal,
    targetDialogs?: HTMLElement[],
  ): Promise<boolean> {
    const dialogs = (
      targetDialogs && targetDialogs.length > 0
        ? targetDialogs
        : this.findVisibleGreetSuccessDialogs()
    ).filter((dialog) => {
      if (!document.contains(dialog) || !isDialogContainerVisible(dialog)) {
        return false;
      }
      return !matchRiskRule(readText(dialog));
    });

    if (dialogs.length === 0) {
      return true;
    }

    for (const dialog of dialogs) {
      const stayBtn = this.findStayButtonInDialog(dialog);
      stayBtn?.click();
    }

    const isAllDismissed = () =>
      dialogs.every((dialog) => !document.contains(dialog) || !isDialogContainerVisible(dialog));

    if (isAllDismissed()) {
      return true;
    }

    const deadline = this.now() + DISMISS_POLL_TIMEOUT_MS;
    while (this.now() < deadline) {
      if (signal?.aborted) {
        return isAllDismissed();
      }
      await sleepAbortable(DISMISS_POLL_INTERVAL_MS, signal);
      if (isAllDismissed()) {
        return true;
      }
    }

    return isAllDismissed();
  }

  private buildMissingChatButtonDiagnostic(container: HTMLElement, rawTitle: string): string {
    const containerDesc = describeElementBrief(container);
    const titleSummary = (rawTitle || '空').slice(0, 24);
    const btnTexts: string[] = [];
    const seen = new Set<string>();

    const candidates = container.querySelectorAll<HTMLElement>(
      'a, button, [role="button"], [class*="btn"], [class*="chat"]',
    );
    for (const el of candidates) {
      if (!isElementVisible(el)) {
        continue;
      }
      const text = readText(el);
      if (!text || text.length > 20 || seen.has(text)) {
        continue;
      }
      seen.add(text);
      btnTexts.push(text);
      if (btnTexts.length >= 4) {
        break;
      }
    }

    const btnsDesc = btnTexts.length > 0 ? btnTexts.join('/') : '无';
    return `未找到可见沟通按钮（容器:${containerDesc}，标题「${titleSummary}」，可见按钮:[${btnsDesc}]）`;
  }

  private buildApplyTimeoutDiagnostic(): string {
    const currentContainer = this.findDetailContainer();
    const latestBtn = currentContainer ? this.findDetailChatButton(currentContainer) : null;
    const btnText = (readText(latestBtn) || '无').slice(0, 20);

    const summaries: string[] = [];
    const seenEls = new Set<HTMLElement>();

    const addOverlaySummary = (el: HTMLElement) => {
      if (seenEls.has(el) || summaries.length >= 3) {
        return;
      }
      seenEls.add(el);
      const snippet = readText(el).slice(0, 30);
      summaries.push(`${describeElementBrief(el)}:"${snippet}"`);
    };

    for (const dialog of queryAllUnique(document, BOSS_SELECTORS.dialogContainers)) {
      if (isDialogContainerVisible(dialog)) {
        addOverlaySummary(dialog);
      }
    }

    if (summaries.length < 3 && document.body) {
      const allNodes = document.body.querySelectorAll<HTMLElement>('*');
      for (const el of allNodes) {
        if (summaries.length >= 3) {
          break;
        }
        if (isInsideExtensionHost(el) || seenEls.has(el)) {
          continue;
        }
        const style = window.getComputedStyle(el);
        if (style.position !== 'fixed' && style.position !== 'sticky') {
          continue;
        }
        const zIndex = Number.parseInt(style.zIndex, 10);
        if (!Number.isFinite(zIndex) || zIndex < FALLBACK_OVERLAY_MIN_Z_INDEX) {
          continue;
        }
        if (!isDialogContainerVisible(el)) {
          continue;
        }
        const text = readText(el);
        if (text.length > 0 && text.length < FALLBACK_OVERLAY_MAX_TEXT_LEN) {
          addOverlaySummary(el);
        }
      }
    }

    const overlayDesc = summaries.length > 0 ? summaries.join('; ') : '无可见弹窗';
    return `详情按钮:「${btnText}」，可见浮层:[${overlayDesc}]`;
  }
}
