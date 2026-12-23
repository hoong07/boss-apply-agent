import { sleepAbortable } from '../engine/throttler';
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
  GREET_SUCCESS_TEXTS,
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

interface DetailFingerprint {
  rawTitle: string;
  title: string;
  rawCompany: string;
  company: string;
  jobId?: string;
}

const TITLE_INCLUDES_MIN_LEN = 4;
const TITLE_INCLUDES_MIN_RATIO = 0.7;

export function normalizeKeyPart(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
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
  if (!detailCompanyText || !expectedCompany) {
    return false;
  }
  if (detailCompanyText === expectedCompany) {
    return true;
  }
  if (detailCompanyText.length < 2 || expectedCompany.length < 2) {
    return false;
  }
  return (
    detailCompanyText.includes(expectedCompany) || expectedCompany.includes(detailCompanyText)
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

function queryAllFirstMatch(root: ParentNode, selectors: readonly string[]): HTMLElement[] {
  for (const selector of selectors) {
    const nodes = Array.from(root.querySelectorAll<HTMLElement>(selector));
    if (nodes.length > 0) {
      return nodes;
    }
  }
  return [];
}

function isElementVisible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) {
    return false;
  }
  if (el.hidden) {
    return false;
  }
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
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

function readDetailFingerprint(container: HTMLElement | null): DetailFingerprint {
  if (!container) {
    return { rawTitle: '', title: '', rawCompany: '', company: '' };
  }
  const rawTitle = readText(queryFirst(container, BOSS_SELECTORS.detailTitle));
  const rawCompany = readText(queryFirst(container, BOSS_SELECTORS.detailCompany));
  const linkEl = queryFirst(container, BOSS_SELECTORS.jobLink) as HTMLAnchorElement | null;
  const href = linkEl?.getAttribute('href') ?? undefined;
  const jobId =
    container.getAttribute('data-jid')?.trim() ||
    container.getAttribute('data-job-id')?.trim() ||
    container.getAttribute('data-encrypt-job-id')?.trim() ||
    linkEl?.getAttribute('data-jid')?.trim() ||
    extractJobIdFromUrl(href);

  return {
    rawTitle,
    title: normalizeKeyPart(rawTitle),
    rawCompany,
    company: normalizeKeyPart(rawCompany),
    jobId: jobId || undefined,
  };
}

export class BossAdapter implements SiteAdapter {
  private readonly cardElementMap = new Map<string, HTMLElement>();
  private readonly originalStyles = new WeakMap<HTMLElement, SavedHighlightStyle>();
  private readonly highlightedCards = new Set<HTMLElement>();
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
        card.getAttribute('data-jid') ??
        card.getAttribute('data-job-id') ??
        card.getAttribute('data-encrypt-job-id') ??
        linkEl?.getAttribute('data-jid') ??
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
        salary: readText(queryFirst(card, BOSS_SELECTORS.salary)) || undefined,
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

    const prevFingerprint = readDetailFingerprint(
      queryFirst(document, BOSS_SELECTORS.detailContainer),
    );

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

      const detailContainer = queryFirst(document, BOSS_SELECTORS.detailContainer);
      if (!detailContainer) {
        lastDiagnostic = '未找到职位详情容器';
      } else {
        const current = readDetailFingerprint(detailContainer);
        const detailBtn = this.findDetailChatButton(detailContainer);

        const titleMatches = isTitleMatched(current.title, expectedTitle);

        const jobIdMatches =
          !expectedJobId || !current.jobId || current.jobId === expectedJobId;

        const companyMatches =
          !hasExpectedCompany ||
          !current.company ||
          isCompanyMatched(current.company, expectedCompany);

        let identitySwitched = true;
        if (prevHasSameTitleDiffIdentity) {
          const switchedByJobId = Boolean(
            expectedJobId && current.jobId && current.jobId === expectedJobId,
          );
          const switchedByCompany = Boolean(
            hasExpectedCompany &&
              current.company &&
              isCompanyMatched(current.company, expectedCompany),
          );
          identitySwitched = switchedByJobId || switchedByCompany;
        }

        if (titleMatches && companyMatches && jobIdMatches && identitySwitched && detailBtn) {
          const detailBtnText = readText(detailBtn);
          return {
            matched: true,
            alreadyCommunicated: Boolean(hasAnyKeyword(detailBtnText, ALREADY_CHAT_TEXTS)),
          };
        }

        if (!detailBtn) {
          lastDiagnostic = '未找到可见沟通按钮';
        } else if (!titleMatches) {
          lastDiagnostic = `标题失配（期望「${job.title}」，实际「${current.rawTitle || '空'}」）`;
        } else if (!companyMatches || !identitySwitched) {
          lastDiagnostic = `公司名或职位标识失配（期望「${job.company}」，实际「${current.rawCompany || '空'}」）`;
        } else if (!jobIdMatches) {
          lastDiagnostic = `职位ID失配（期望「${expectedJobId}」，实际「${current.jobId || '空'}」）`;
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

    const detailContainer = queryFirst(document, BOSS_SELECTORS.detailContainer);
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

  async triggerApply(job: JobSummary, signal: AbortSignal): Promise<ApplyActionResult> {
    const preRisk = this.detectRiskSignal();
    if (preRisk) {
      return { status: 'risk', risk: preRisk };
    }

    const detailContainer = queryFirst(document, BOSS_SELECTORS.detailContainer);
    if (!detailContainer) {
      return {
        status: 'failed',
        reason: `未找到职位详情容器（职位：${job.title}）`,
      };
    }

    const button = this.findDetailChatButton(detailContainer);
    if (!button) {
      return {
        status: 'failed',
        reason: `未找到「立即沟通」按钮（职位：${job.title}）`,
      };
    }

    const beforeText = readText(button);
    if (hasAnyKeyword(beforeText, ALREADY_CHAT_TEXTS)) {
      return { status: 'already_communicated' };
    }

    button.click();

    const deadline = this.now() + 5000;
    while (this.now() < deadline) {
      if (signal.aborted) {
        return { status: 'failed', reason: '操作已中止' };
      }

      const risk = this.detectRiskSignal();
      if (risk) {
        return { status: 'risk', risk };
      }

      const currentContainer = queryFirst(document, BOSS_SELECTORS.detailContainer);
      const latestBtn = currentContainer ? this.findDetailChatButton(currentContainer) : null;
      const latestText = readText(latestBtn);
      if (hasAnyKeyword(latestText, ALREADY_CHAT_TEXTS)) {
        this.dismissGreetSuccessDialog();
        return { status: 'applied' };
      }

      if (this.hasGreetSuccessDialog()) {
        this.dismissGreetSuccessDialog();
        return { status: 'applied' };
      }

      await sleepAbortable(200, signal);
    }

    const postRisk = this.detectRiskSignal();
    if (postRisk) {
      return { status: 'risk', risk: postRisk };
    }

    return {
      status: 'failed',
      reason: '点击「立即沟通」后未检测到沟通成功状态切换',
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

    const dialogs = queryAllFirstMatch(document, BOSS_SELECTORS.dialogContainers);
    for (const dialog of dialogs) {
      if (!isElementVisible(dialog)) {
        continue;
      }
      const text = readText(dialog);
      if (!text) {
        continue;
      }
      for (const rule of RISK_TEXT_RULES) {
        const matched = hasAnyKeyword(text, rule.keywords);
        if (matched) {
          return {
            kind: rule.kind,
            reason: rule.reason,
            matchedText: matched,
            detectedAt: this.now(),
          };
        }
      }
    }

    return null;
  }

  getDiagnostics(): string[] {
    const notes: string[] = [];
    if (queryAllFirstMatch(document, BOSS_SELECTORS.jobCard).length === 0) {
      notes.push('未匹配到职位卡片选择器，请确认位于 Boss 直聘职位列表页或更新 selectors.ts');
    }
    if (!queryFirst(document, BOSS_SELECTORS.detailContainer)) {
      notes.push('当前未检测到右侧职位详情容器节点');
    }
    return notes;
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
    const candidates = Array.from(scope.querySelectorAll<HTMLElement>('a, button'));
    for (const el of candidates) {
      if (requireVisible && !isElementVisible(el)) {
        continue;
      }
      const text = readText(el);
      if (text && hasAnyKeyword(text, texts)) {
        return el;
      }
    }
    return null;
  }

  private hasGreetSuccessDialog(): boolean {
    const dialogs = queryAllFirstMatch(document, BOSS_SELECTORS.dialogContainers);
    return dialogs.some(
      (dialog) =>
        isElementVisible(dialog) && Boolean(hasAnyKeyword(readText(dialog), GREET_SUCCESS_TEXTS)),
    );
  }

  private dismissGreetSuccessDialog(): void {
    const dialogs = queryAllFirstMatch(document, BOSS_SELECTORS.dialogContainers);
    for (const dialog of dialogs) {
      if (!isElementVisible(dialog)) {
        continue;
      }
      const text = readText(dialog);
      if (!hasAnyKeyword(text, GREET_SUCCESS_TEXTS)) {
        continue;
      }
      // Never dismiss dialogs that contain any risk keywords
      if (RISK_TEXT_RULES.some((rule) => hasAnyKeyword(text, rule.keywords))) {
        continue;
      }
      const stayBtn =
        this.findButtonByText(dialog, STAY_ON_PAGE_TEXTS, false) ??
        queryFirst(dialog, BOSS_SELECTORS.dialogStayButtons);
      stayBtn?.click();
    }
  }
}
