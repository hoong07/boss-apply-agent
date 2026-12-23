import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BossAdapter, isTitleMatched } from '../src/adapter/bossAdapter';

function markVisible(el: HTMLElement, width = 120, height = 36): void {
  el.getBoundingClientRect = () =>
    ({
      width,
      height,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

function createJobCard(params: {
  jid: string;
  title: string;
  company: string;
  chatText?: string;
}): HTMLElement {
  const card = document.createElement('li');
  card.className = 'job-card-wrapper';
  card.setAttribute('data-jid', params.jid);

  const link = document.createElement('a');
  link.className = 'job-card-left';
  link.setAttribute('href', `/job_detail/${params.jid}.html`);
  link.addEventListener('click', (e) => e.preventDefault());

  const titleEl = document.createElement('span');
  titleEl.className = 'job-name';
  titleEl.textContent = params.title;
  link.appendChild(titleEl);
  card.appendChild(link);

  const companyEl = document.createElement('div');
  companyEl.className = 'company-name';
  const companyLink = document.createElement('a');
  companyLink.textContent = params.company;
  companyEl.appendChild(companyLink);
  card.appendChild(companyEl);

  if (params.chatText) {
    const btn = document.createElement('button');
    btn.className = 'start-chat-btn';
    btn.textContent = params.chatText;
    markVisible(btn);
    card.appendChild(btn);
  }

  return card;
}

function createDetailPane(params: {
  containerClass?: string;
  title?: string;
  company?: string;
  chatText?: string;
  jid?: string;
}): {
  container: HTMLElement;
  titleEl: HTMLElement;
  companyEl: HTMLElement | null;
  chatBtn: HTMLElement;
} {
  const container = document.createElement('div');
  container.className = params.containerClass ?? 'job-detail-box';
  if (params.jid) {
    container.setAttribute('data-jid', params.jid);
  }

  const titleEl = document.createElement('h1');
  titleEl.className = 'job-name';
  titleEl.textContent = params.title ?? '';
  container.appendChild(titleEl);

  let companyEl: HTMLElement | null = null;
  if (params.company !== undefined) {
    companyEl = document.createElement('div');
    companyEl.className = 'company-name';
    companyEl.textContent = params.company;
    container.appendChild(companyEl);
  }

  const chatBtn = document.createElement('a');
  chatBtn.className = 'op-btn-chat';
  chatBtn.textContent = params.chatText ?? '立即沟通';
  markVisible(chatBtn);
  container.appendChild(chatBtn);

  document.body.appendChild(container);
  return { container, titleEl, companyEl, chatBtn };
}

describe('BossAdapter', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('BUG-1 regression: returns matched=false with diagnostic reason after 4500ms timeout when detail stays stale', async () => {
    const card1 = createJobCard({
      jid: 'job-1',
      title: '前端开发实习生（React/TS）',
      company: '星河科技',
    });
    const card3 = createJobCard({
      jid: 'job-3',
      title: 'Next.js 全栈实习生',
      company: '极光数科',
    });
    document.body.append(card1, card3);

    // Detail pane remains stuck on card 1 even after clicking card 3
    createDetailPane({
      title: '前端开发实习生（React/TS）',
      company: '星河科技',
      chatText: '立即沟通',
    });

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const controller = new AbortController();

    const promise = adapter.openJobDetail(jobs[1], controller.signal);
    await vi.advanceTimersByTimeAsync(5000);
    const result = await promise;

    expect(result.matched).toBe(false);
    expect(result.alreadyCommunicated).toBe(false);
    expect(result.reason).toContain('超时');
    expect(result.reason).toContain('标题失配');
    expect(result.reason).toContain('Next.js 全栈实习生');
  });

  it('matches normally when detail updates asynchronously and detects alreadyCommunicated', async () => {
    const card1 = createJobCard({
      jid: 'job-1',
      title: '前端开发实习生（React/TS）',
      company: '星河科技',
    });
    const card3 = createJobCard({
      jid: 'job-3',
      title: 'Next.js 全栈实习生',
      company: '极光数科',
    });
    document.body.append(card1, card3);

    const { titleEl, companyEl, chatBtn } = createDetailPane({
      containerClass: 'job-detail-body',
      title: '前端开发实习生（React/TS）',
      company: '星河科技',
      chatText: '立即沟通',
    });

    card3.addEventListener('click', () => {
      setTimeout(() => {
        titleEl.textContent = 'Next.js 全栈实习生';
        if (companyEl) {
          companyEl.textContent = '极光数科';
        }
        chatBtn.textContent = '继续沟通';
      }, 300);
    });

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const controller = new AbortController();

    const promise = adapter.openJobDetail(jobs[1], controller.signal);
    await vi.advanceTimersByTimeAsync(600);
    const result = await promise;

    expect(result).toEqual({ matched: true, alreadyCommunicated: true });
  });

  it('prevents same-title different-company mismatch and succeeds once detail switches to target company', async () => {
    const card1 = createJobCard({
      jid: 'same-1',
      title: '前端开发实习生',
      company: '星河科技',
    });
    const card2 = createJobCard({
      jid: 'same-2',
      title: '前端开发实习生',
      company: '光年智算',
    });
    document.body.append(card1, card2);

    const { companyEl } = createDetailPane({
      title: '前端开发实习生',
      company: '星河科技',
      chatText: '立即沟通',
    });

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const controller = new AbortController();

    // Case A: detail stays on 星河科技 -> must time out with matched=false
    const stuckPromise = adapter.openJobDetail(jobs[1], controller.signal);
    await vi.advanceTimersByTimeAsync(5000);
    const stuckResult = await stuckPromise;
    expect(stuckResult.matched).toBe(false);
    expect(stuckResult.reason).toContain('公司名');

    // Case B: detail switches company to 光年智算 -> returns matched=true
    card2.addEventListener('click', () => {
      setTimeout(() => {
        if (companyEl) {
          companyEl.textContent = '光年智算 · B轮';
        }
      }, 250);
    });
    const okPromise = adapter.openJobDetail(jobs[1], controller.signal);
    await vi.advanceTimersByTimeAsync(600);
    const okResult = await okPromise;
    expect(okResult).toEqual({ matched: true, alreadyCommunicated: false });
  });

  it('gracefully degrades when detail pane has no readable company element', async () => {
    const card = createJobCard({
      jid: 'no-company-detail',
      title: 'React 前端开发',
      company: '星河科技',
    });
    document.body.append(card);

    // Detail pane omits company selector
    createDetailPane({
      title: 'React 前端开发',
      company: undefined,
      chatText: '立即沟通',
    });

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const controller = new AbortController();

    const result = await adapter.openJobDetail(jobs[0], controller.signal);
    expect(result).toEqual({ matched: true, alreadyCommunicated: false });
  });

  it('rejects short skeleton title fragments and loose substring mismatches', () => {
    expect(isTitleMatched('前端', '前端开发实习生')).toBe(false);
    expect(isTitleMatched('前端开发', '前端开发实习生')).toBe(false);
    expect(isTitleMatched('前端开发实习生（react/ts）', '前端开发实习生')).toBe(false);
    expect(isTitleMatched('前端开发实习生', '前端开发实习生')).toBe(true);
    expect(isTitleMatched('前端开发实习生-急招', '前端开发实习生')).toBe(true);
  });

  it('ignores hidden transition chat buttons in detail container', async () => {
    const card = createJobCard({
      jid: 'hidden-btn-job',
      title: 'Vue 前端工程师',
      company: '云端网络',
    });
    document.body.append(card);

    const { container, chatBtn } = createDetailPane({
      title: 'Vue 前端工程师',
      company: '云端网络',
      chatText: '立即沟通',
    });
    // Hide the existing button
    chatBtn.style.display = 'none';

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const controller = new AbortController();

    const failPromise = adapter.openJobDetail(jobs[0], controller.signal);
    await vi.advanceTimersByTimeAsync(5000);
    const failResult = await failPromise;
    expect(failResult.matched).toBe(false);
    expect(failResult.reason).toContain('可见沟通按钮');

    // Add a visible second button -> now matches
    const visibleBtn = document.createElement('button');
    visibleBtn.className = 'op-btn-chat';
    visibleBtn.textContent = '立即沟通';
    markVisible(visibleBtn);
    container.appendChild(visibleBtn);

    const okResult = await adapter.openJobDetail(jobs[0], controller.signal);
    expect(okResult).toEqual({ matched: true, alreadyCommunicated: false });
  });

  it('triggerApply never falls back to left card chat button when detailContainer is missing', async () => {
    const card = createJobCard({
      jid: 'left-only-1',
      title: '前端工程师',
      company: '测试公司',
      chatText: '立即沟通',
    });
    document.body.append(card);

    const leftBtn = card.querySelector<HTMLButtonElement>('.start-chat-btn')!;
    const leftClickSpy = vi.fn();
    leftBtn.addEventListener('click', leftClickSpy);

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const controller = new AbortController();

    const result = await adapter.triggerApply(jobs[0], controller.signal);
    expect(result.status).toBe('failed');
    expect(result.reason).toContain('详情容器');
    expect(leftClickSpy).not.toHaveBeenCalled();
  });

  it('BUG-2 regression: highlights right chat button with !important, restores original inline styles on clear, and never highlights left button when detailContainer is absent', () => {
    const card = createJobCard({
      jid: 'hl-1',
      title: '前端开发',
      company: '星河科技',
      chatText: '立即沟通',
    });
    document.body.append(card);
    const leftBtn = card.querySelector<HTMLButtonElement>('.start-chat-btn')!;
    const adapter = new BossAdapter();
    adapter.scanVisibleJobs();

    // Without detailContainer, left card button must NOT be highlighted
    adapter.highlightDetailChatButton('dry-run');
    expect(leftBtn.style.getPropertyValue('outline')).toBe('');

    // With detailContainer, right button receives !important highlight and restores original box-shadow on clear
    const { chatBtn } = createDetailPane({
      title: '前端开发',
      company: '星河科技',
      chatText: '立即沟通',
    });
    chatBtn.style.setProperty('box-shadow', '0 2px 6px rgba(0, 0, 0, 0.2)');

    adapter.highlightDetailChatButton('dry-run');
    expect(chatBtn.style.getPropertyValue('outline')).toContain('#f59e0b');
    expect(chatBtn.style.getPropertyPriority('outline')).toBe('important');
    expect(chatBtn.style.getPropertyPriority('box-shadow')).toBe('important');

    adapter.highlightDetailChatButton('clear');
    expect(chatBtn.style.getPropertyValue('outline')).toBe('');
    expect(chatBtn.style.getPropertyValue('box-shadow')).toBe('0 2px 6px rgba(0, 0, 0, 0.2)');

    // clearHighlights cleans both cards and detail button
    card.style.setProperty('outline', '1px dashed gray');
    const jobs = adapter.scanVisibleJobs();
    adapter.highlightJobCard(jobs[0], 'dry-run');
    adapter.highlightDetailChatButton('dry-run');
    adapter.clearHighlights();
    expect(card.style.getPropertyValue('outline')).toBe('1px dashed gray');
    expect(chatBtn.style.getPropertyValue('outline')).toBe('');
    expect(chatBtn.style.getPropertyValue('box-shadow')).toBe('0 2px 6px rgba(0, 0, 0, 0.2)');
  });
});
