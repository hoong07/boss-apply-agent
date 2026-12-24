import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BossAdapter,
  isCompanyMatched,
  isDialogContainerVisible,
  isGreetSuccessText,
  isTitleMatched,
  stripDetailCompanySuffix,
} from '../src/adapter/bossAdapter';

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
  markVisible(container, 600, 500);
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

  it('BUG-4 #1 & #6: bypasses hidden .dialog-wrap short-circuit, recognizes .greet-boss-dialog even when chat button stays 立即沟通, and dismisses dialog', async () => {
    // Hidden .dialog-wrap earlier in DOM used to short-circuit queryAllFirstMatch
    const hiddenWrap = document.createElement('div');
    hiddenWrap.className = 'dialog-wrap';
    hiddenWrap.style.display = 'none';
    hiddenWrap.textContent = '隐藏的无关弹窗';
    document.body.appendChild(hiddenWrap);

    const card = createJobCard({ jid: 'b4-1', title: 'React 实习生', company: '极客云' });
    document.body.appendChild(card);
    const { chatBtn } = createDetailPane({
      title: 'React 实习生',
      company: '极客云',
      chatText: '立即沟通',
    });

    const stayClickSpy = vi.fn();
    chatBtn.addEventListener('click', () => {
      // Simulate real Boss behavior: right chatBtn stays "立即沟通" while greet dialog pops up
      const dialog = document.createElement('div');
      dialog.className = 'greet-boss-dialog';
      markVisible(dialog, 420, 260);
      const title = document.createElement('div');
      title.textContent = '已向 BOSS 发送消息';
      const stayBtn = document.createElement('span');
      stayBtn.className = 'cancel-btn';
      stayBtn.textContent = '留在此页';
      markVisible(stayBtn, 80, 32);
      stayBtn.addEventListener('click', () => {
        stayClickSpy();
        dialog.remove();
      });
      dialog.append(title, stayBtn);
      document.body.appendChild(dialog);
    });

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const resultPromise = adapter.triggerApply(jobs[0], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(500);
    const result = await resultPromise;

    expect(result).toEqual({ status: 'applied', clicked: true });
    expect(stayClickSpy).toHaveBeenCalledTimes(1);
    expect(chatBtn.textContent).toBe('立即沟通');
    expect(document.querySelector('.greet-boss-dialog')).toBeNull();
  });

  it('BUG-4 #2: detectRiskSignal and triggerApply never short-circuit on hidden .dialog-wrap and prioritize risk over success', async () => {
    const hiddenWrap = document.createElement('div');
    hiddenWrap.className = 'dialog-wrap';
    hiddenWrap.style.display = 'none';
    document.body.appendChild(hiddenWrap);

    const card = createJobCard({ jid: 'b4-risk', title: '前端工程师', company: '风控测试' });
    document.body.appendChild(card);
    const { chatBtn } = createDetailPane({
      title: '前端工程师',
      company: '风控测试',
      chatText: '立即沟通',
    });

    const closeSpy = vi.fn();
    chatBtn.addEventListener('click', () => {
      const riskDialog = document.createElement('div');
      riskDialog.className = 'boss-dialog';
      markVisible(riskDialog, 360, 220);
      const body = document.createElement('div');
      body.textContent = '提示：今日沟通已达上限，请完成滑块安全校验';
      const closeBtn = document.createElement('button');
      closeBtn.className = 'cancel-btn';
      closeBtn.textContent = '留在此页';
      markVisible(closeBtn, 80, 30);
      closeBtn.addEventListener('click', closeSpy);
      riskDialog.append(body, closeBtn);
      document.body.appendChild(riskDialog);
    });

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const resultPromise = adapter.triggerApply(jobs[0], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(500);
    const result = await resultPromise;

    expect(result.status).toBe('risk');
    expect(result.risk?.kind).toBe('daily_limit');
    expect(adapter.detectRiskSignal()?.kind).toBe('daily_limit');
    expect(closeSpy).not.toHaveBeenCalled();
  });

  it('BUG-4 #3: detects position:fixed dialogs (offsetParent===null) and zero-height wrapper with visible inner card', async () => {
    // 1. position: fixed dialog with offsetParent === null
    const fixedDialog = document.createElement('div');
    fixedDialog.className = 'boss-dialog__wrapper';
    fixedDialog.style.position = 'fixed';
    fixedDialog.style.opacity = '1';
    Object.defineProperty(fixedDialog, 'offsetParent', { value: null, configurable: true });
    markVisible(fixedDialog, 400, 240);
    fixedDialog.textContent = '已向BOSS发送消息';
    document.body.appendChild(fixedDialog);
    expect(isDialogContainerVisible(fixedDialog)).toBe(true);
    fixedDialog.remove();

    // 2. Zero-height outer wrapper (.dialog-wrap) containing position:fixed visible inner card
    const wrapper = document.createElement('div');
    wrapper.className = 'dialog-wrap';
    // wrapper keeps 0x0 rect in jsdom
    const innerCard = document.createElement('div');
    innerCard.style.position = 'fixed';
    markVisible(innerCard, 380, 220);
    innerCard.textContent = '已向BOSS发送消息';
    const stayBtn = document.createElement('span');
    stayBtn.textContent = '留在此页';
    markVisible(stayBtn, 70, 28);
    stayBtn.addEventListener('click', () => {
      wrapper.style.display = 'none';
    });
    innerCard.appendChild(stayBtn);
    wrapper.appendChild(innerCard);

    expect(isDialogContainerVisible(wrapper)).toBe(true);

    const card = createJobCard({ jid: 'b4-zero-h', title: '前端实习', company: '云测' });
    document.body.appendChild(card);
    const { chatBtn } = createDetailPane({
      title: '前端实习',
      company: '云测',
      chatText: '立即沟通',
    });
    chatBtn.addEventListener('click', () => {
      document.body.appendChild(wrapper);
    });

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const resultPromise = adapter.triggerApply(jobs[0], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(500);
    const result = await resultPromise;

    expect(result).toEqual({ status: 'applied', clicked: true });
    expect(isDialogContainerVisible(wrapper)).toBe(false);
  });

  it('BUG-4 #4: bounded fixed overlay fallback recognizes custom class greet modal while rejecting marketing "立即查看" popups', async () => {
    expect(isGreetSuccessText('会员特惠活动，立即查看详情')).toBe(false);
    expect(isGreetSuccessText('已向 BOSS 发送消息')).toBe(true);
    expect(isGreetSuccessText('提示信息 留在此页 继续沟通')).toBe(true);

    const card = createJobCard({ jid: 'b4-fallback', title: 'TS 开发', company: '新星科技' });
    document.body.appendChild(card);
    const { chatBtn } = createDetailPane({
      title: 'TS 开发',
      company: '新星科技',
      chatText: '立即沟通',
    });

    // Unrelated visible marketing modal with "立即查看" must NOT trigger false positive
    const promoModal = document.createElement('div');
    promoModal.className = 'boss-popup__wrapper';
    markVisible(promoModal, 300, 200);
    promoModal.textContent = '简历曝光升级，立即查看';
    document.body.appendChild(promoModal);

    chatBtn.addEventListener('click', () => {
      const customToast = document.createElement('div');
      customToast.className = 'custom-fixed-toast';
      customToast.style.position = 'fixed';
      customToast.style.zIndex = '2000';
      markVisible(customToast, 360, 200);
      const msg = document.createElement('p');
      msg.textContent = '已向BOSS发送消息';
      const stay = document.createElement('div');
      stay.textContent = '留在此页';
      markVisible(stay, 72, 28);
      stay.addEventListener('click', () => customToast.remove());
      customToast.append(msg, stay);
      document.body.appendChild(customToast);
    });

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const resultPromise = adapter.triggerApply(jobs[0], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(500);
    const result = await resultPromise;

    expect(result).toEqual({ status: 'applied', clicked: true });
    expect(document.querySelector('.custom-fixed-toast')).toBeNull();
  });

  it('BUG-4 #5: clicks non-button <span class="cancel-btn">留在此页</span> and strictly excludes 继续沟通', async () => {
    const card = createJobCard({ jid: 'b4-span', title: '前端研发', company: '蓝鲸数科' });
    document.body.appendChild(card);
    const { chatBtn } = createDetailPane({
      title: '前端研发',
      company: '蓝鲸数科',
      chatText: '立即沟通',
    });

    const staySpy = vi.fn();
    const continueChatSpy = vi.fn();

    chatBtn.addEventListener('click', () => {
      const dialog = document.createElement('div');
      dialog.className = 'greet-boss-dialog';
      markVisible(dialog, 420, 240);

      const header = document.createElement('div');
      header.textContent = '已向BOSS发送消息';

      // Put 继续沟通 BEFORE 留在此页 to ensure exclusion works regardless of DOM order
      const continueLink = document.createElement('a');
      continueLink.className = 'btn-chat';
      continueLink.textContent = '继续沟通';
      markVisible(continueLink, 90, 32);
      continueLink.addEventListener('click', continueChatSpy);

      const staySpan = document.createElement('span');
      staySpan.className = 'cancel-btn';
      staySpan.textContent = '留在此页';
      markVisible(staySpan, 90, 32);
      staySpan.addEventListener('click', () => {
        staySpy();
        dialog.remove();
      });

      dialog.append(header, continueLink, staySpan);
      document.body.appendChild(dialog);
    });

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const resultPromise = adapter.triggerApply(jobs[0], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(500);
    const result = await resultPromise;

    expect(result).toEqual({ status: 'applied', clicked: true });
    expect(staySpy).toHaveBeenCalledTimes(1);
    expect(continueChatSpy).not.toHaveBeenCalled();
  });

  it('BUG-4 #7 (Policy 1): cleans dismissible residual dialog before applying, and aborts without clicking when residual dialog cannot be dismissed', async () => {
    const card = createJobCard({ jid: 'b4-residual', title: '全栈实习生', company: '智帆科技' });
    document.body.appendChild(card);
    const { chatBtn } = createDetailPane({
      title: '全栈实习生',
      company: '智帆科技',
      chatText: '立即沟通',
    });

    const applyClickSpy = vi.fn();
    chatBtn.addEventListener('click', () => {
      applyClickSpy();
      chatBtn.textContent = '继续沟通';
    });

    // Case A: residual dialog cannot be closed -> abort without clicking chatBtn
    const stuckDialog = document.createElement('div');
    stuckDialog.className = 'greet-boss-dialog';
    markVisible(stuckDialog, 400, 220);
    stuckDialog.textContent = '已向BOSS发送消息';
    document.body.appendChild(stuckDialog);

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const failPromise = adapter.triggerApply(jobs[0], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1500);
    const failResult = await failPromise;

    expect(failResult.status).toBe('failed');
    expect(failResult.clicked).toBe(false);
    expect(failResult.reason).toContain('残留发送成功弹窗关闭失败');
    expect(applyClickSpy).not.toHaveBeenCalled();

    // Case B: make residual dialog dismissible -> closes first, then clicks current job and succeeds
    const stayBtn = document.createElement('span');
    stayBtn.textContent = '留在此页';
    markVisible(stayBtn, 80, 30);
    stayBtn.addEventListener('click', () => stuckDialog.remove());
    stuckDialog.appendChild(stayBtn);

    const okPromise = adapter.triggerApply(jobs[0], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(500);
    const okResult = await okPromise;

    expect(okResult).toEqual({ status: 'applied', clicked: true });
    expect(applyClickSpy).toHaveBeenCalledTimes(1);
  });

  it('BUG-4 #8 adapter side (Policy 2): returns applied with dialogDismissFailed=true when message sent but closing dialog times out', async () => {
    const card = createJobCard({ jid: 'b4-dismiss-fail', title: 'Web 前端', company: '晨曦科技' });
    document.body.appendChild(card);
    const { chatBtn } = createDetailPane({
      title: 'Web 前端',
      company: '晨曦科技',
      chatText: '立即沟通',
    });

    chatBtn.addEventListener('click', () => {
      const stubbornDialog = document.createElement('div');
      stubbornDialog.className = 'greet-boss-dialog';
      markVisible(stubbornDialog, 400, 220);
      stubbornDialog.textContent = '已向BOSS发送消息';
      // Stay button does nothing so dialog never disappears
      const brokenStay = document.createElement('span');
      brokenStay.textContent = '留在此页';
      markVisible(brokenStay, 80, 30);
      stubbornDialog.appendChild(brokenStay);
      document.body.appendChild(stubbornDialog);
    });

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const promise = adapter.triggerApply(jobs[0], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1600);
    const result = await promise;

    expect(result.status).toBe('applied');
    expect(result.clicked).toBe(true);
    expect(result.dialogDismissFailed).toBe(true);
    expect(result.warningReason).toContain('已发送并已记录去重');
  });

  it('BUG-4 #10: skips leading hidden .job-detail-box, matches .op-btn-chat without self-prefix, and outputs read-only timeout diagnostics', async () => {
    // Hidden stale .job-detail-box before the active visible one
    const hiddenDetail = document.createElement('div');
    hiddenDetail.className = 'job-detail-box';
    hiddenDetail.style.display = 'none';
    const hiddenTitle = document.createElement('h1');
    hiddenTitle.className = 'job-name';
    hiddenTitle.textContent = '隐藏旧职位';
    hiddenDetail.appendChild(hiddenTitle);
    document.body.appendChild(hiddenDetail);

    const card = createJobCard({ jid: 'b4-scope', title: 'Next.js 工程师', company: '海浪科技' });
    document.body.appendChild(card);
    const { container, chatBtn } = createDetailPane({
      containerClass: 'job-detail-box',
      title: 'Next.js 工程师',
      company: '海浪科技',
      chatText: '立即沟通',
    });
    markVisible(container, 600, 500);

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();

    // Directly finds visible .job-detail-box and its .op-btn-chat
    const openResult = await adapter.openJobDetail(jobs[0], new AbortController().signal);
    expect(openResult).toEqual({ matched: true, alreadyCommunicated: false });

    // Trigger timeout diagnostic test (no state change on click)
    const timeoutPromise = adapter.triggerApply(jobs[0], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(5500);
    const timeoutResult = await timeoutPromise;

    expect(timeoutResult.status).toBe('failed');
    expect(timeoutResult.clicked).toBe(true);
    expect(timeoutResult.reason).toContain('详情按钮:「立即沟通」');
    expect(timeoutResult.reason).toContain('可见浮层:');

    // Missing chat button diagnostic includes container class & title
    chatBtn.style.display = 'none';
    const collectBtn = document.createElement('button');
    collectBtn.textContent = '收藏';
    markVisible(collectBtn, 60, 28);
    container.appendChild(collectBtn);

    const missingBtnPromise = adapter.openJobDetail(jobs[0], new AbortController().signal);
    await vi.advanceTimersByTimeAsync(5000);
    const missingBtnResult = await missingBtnPromise;

    expect(missingBtnResult.matched).toBe(false);
    expect(missingBtnResult.reason).toContain('div.job-detail-box');
    expect(missingBtnResult.reason).toContain('Next.js 工程师');
    expect(missingBtnResult.reason).toContain('收藏');
  });

  it('Phase 2: extracts detail HR activity (selector & fallback) and JD description safely without throwing', () => {
    const card = createJobCard({ jid: 'p2-ctx', title: 'React 实习生', company: '极光科技' });
    document.body.appendChild(card);
    const { container } = createDetailPane({
      title: 'React 实习生',
      company: '极光科技',
    });

    const bossInfo = document.createElement('div');
    bossInfo.className = 'job-boss-info';
    const activeSpan = document.createElement('span');
    activeSpan.textContent = '3日内活跃';
    bossInfo.appendChild(activeSpan);

    const desc = document.createElement('div');
    desc.className = 'job-sec-text';
    desc.textContent = '负责 React 与 TypeScript 前端开发，双休不加班。';
    container.append(bossInfo, desc);

    const adapter = new BossAdapter();
    const [job] = adapter.scanVisibleJobs();
    const ctx = adapter.extractJobDetailContext(job);

    expect(ctx.hrActiveText).toBe('3日内活跃');
    expect(ctx.description).toContain('React 与 TypeScript');
  });

  it('Phase 2: marks filtered card with bottom flow bar (never display:none, never mutates block card position), prevents duplicates & scan pollution, and restores original style on clear', () => {
    const card = createJobCard({ jid: 'p2-badge', title: '外包前端', company: '外包公司' });
    const salary = document.createElement('span');
    salary.className = 'salary';
    salary.textContent = '200-220元/天';
    card.appendChild(salary);
    card.style.setProperty('opacity', '0.9');
    card.style.setProperty('position', 'static');
    document.body.appendChild(card);

    const adapter = new BossAdapter();
    const [job] = adapter.scanVisibleJobs();

    adapter.markCardFiltered(job, '黑名单');
    expect(card.style.getPropertyValue('display')).not.toBe('none');
    expect(card.style.getPropertyValue('opacity')).toBe('0.55');
    // Regular block card MUST keep its original position untouched
    expect(card.style.getPropertyValue('position')).toBe('static');

    const badge = card.querySelector<HTMLElement>('[data-baa-filter-badge="1"]')!;
    expect(badge).not.toBeNull();
    expect(badge.tagName).toBe('DIV');
    expect(badge.style.getPropertyValue('position')).not.toBe('absolute');
    expect(card.lastElementChild).toBe(badge);
    expect(badge.textContent).toBe('已过滤 · 黑名单');

    // Repeat call updates text without inserting duplicate nodes
    adapter.markCardFiltered(job, 'HR不活跃');
    expect(card.querySelectorAll('[data-baa-filter-badge="1"]')).toHaveLength(1);
    expect(badge.textContent).toBe('已过滤 · HR不活跃');

    // Rescan is not polluted by badge text
    const [rescanned] = adapter.scanVisibleJobs();
    expect(rescanned.title).toBe('外包前端');
    expect(rescanned.company).toBe('外包公司');
    expect(rescanned.salary).toBe('200-220元/天');

    adapter.clearFilteredMarks();
    expect(card.querySelector('[data-baa-filter-badge="1"]')).toBeNull();
    expect(card.style.getPropertyValue('opacity')).toBe('0.9');
    expect(card.style.getPropertyValue('position')).toBe('static');
  });

  it('BUG-P2-1 flex fallbacks: handles row+wrap, row+nowrap with vertical column, and row+nowrap absolute fallback with lossless position restore', () => {
    // 1. flex-direction: row; flex-wrap: wrap -> full-width wrapped bottom row, card position untouched
    const wrapCard = createJobCard({ jid: 'flex-wrap', title: '前端 A', company: '公司 A' });
    wrapCard.style.display = 'flex';
    wrapCard.style.flexDirection = 'row';
    wrapCard.style.flexWrap = 'wrap';
    document.body.appendChild(wrapCard);

    // 2. flex-direction: row; flex-wrap: nowrap with vertical .job-card-left -> inserted into vertical column
    const nowrapColCard = createJobCard({ jid: 'flex-nowrap-col', title: '前端 B', company: '公司 B' });
    nowrapColCard.style.display = 'flex';
    nowrapColCard.style.flexDirection = 'row';
    nowrapColCard.style.flexWrap = 'nowrap';
    const leftCol = nowrapColCard.querySelector<HTMLElement>('.job-card-left')!;
    leftCol.style.display = 'block';
    document.body.appendChild(nowrapColCard);

    // 3. flex-direction: row; flex-wrap: nowrap with NO safe vertical column -> absolute top-left fallback + restores card position
    const nowrapBareCard = document.createElement('li');
    nowrapBareCard.className = 'job-card-wrapper';
    nowrapBareCard.setAttribute('data-jid', 'flex-nowrap-bare');
    nowrapBareCard.style.display = 'flex';
    nowrapBareCard.style.flexDirection = 'row';
    nowrapBareCard.style.flexWrap = 'nowrap';
    nowrapBareCard.style.setProperty('position', 'static');
    const bareTitle = document.createElement('span');
    bareTitle.className = 'job-name';
    bareTitle.textContent = '前端 C';
    const bareCompany = document.createElement('span');
    bareCompany.className = 'company-name';
    bareCompany.textContent = '公司 C';
    nowrapBareCard.append(bareTitle, bareCompany);
    document.body.appendChild(nowrapBareCard);

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();

    adapter.markCardFiltered(jobs[0], '薪资过低');
    const wrapBadge = wrapCard.querySelector<HTMLElement>('[data-baa-filter-badge="1"]')!;
    expect(wrapBadge.style.getPropertyValue('flex')).toBe('0 0 100%');
    expect(wrapBadge.style.getPropertyValue('width')).toBe('100%');
    expect(wrapCard.style.getPropertyValue('position')).toBe('');

    adapter.markCardFiltered(jobs[1], '黑名单');
    const colBadge = nowrapColCard.querySelector<HTMLElement>('[data-baa-filter-badge="1"]')!;
    expect(colBadge.parentElement).toBe(leftCol);
    expect(colBadge.style.getPropertyValue('position')).not.toBe('absolute');
    expect(nowrapColCard.style.getPropertyValue('position')).toBe('');

    adapter.markCardFiltered(jobs[2], '标题排除');
    const bareBadge = nowrapBareCard.querySelector<HTMLElement>('[data-baa-filter-badge="1"]')!;
    expect(bareBadge.style.getPropertyValue('position')).toBe('absolute');
    expect(bareBadge.style.getPropertyValue('top')).toBe('4px');
    expect(bareBadge.style.getPropertyValue('left')).toBe('8px');
    expect(nowrapBareCard.style.getPropertyValue('position')).toBe('relative');

    adapter.clearFilteredMarks();
    expect(nowrapBareCard.style.getPropertyValue('position')).toBe('static');
    expect(document.querySelectorAll('[data-baa-filter-badge="1"]')).toHaveLength(0);
  });

  it('BUG-5 #1 (Tier 1): accepts agency/subsidiary company mismatch when both job IDs match (data-jobid & a.more-job-desc) and attaches notice', async () => {
    const card1 = createJobCard({
      jid: 'jid-agency-1',
      title: '周结深圳ai采集协助实习生',
      company: '至顶科技',
    });
    const card2 = createJobCard({
      jid: 'jid-agency-2',
      title: '前端开发实习生',
      company: '某品牌科技',
    });
    document.body.append(card1, card2);

    // Source A: data-jobid inside detail container
    const detail1 = document.createElement('div');
    detail1.className = 'job-detail-box';
    markVisible(detail1, 600, 500);
    detail1.setAttribute('data-jobid', 'jid-agency-1');
    const title1 = document.createElement('h1');
    title1.className = 'job-name';
    title1.textContent = '周结深圳ai采集协助实习生';
    const bossAttr1 = document.createElement('div');
    bossAttr1.className = 'boss-info-attr';
    bossAttr1.textContent = '国科云腾 · 人才鉴别官';
    const btn1 = document.createElement('a');
    btn1.className = 'op-btn-chat';
    btn1.textContent = '立即沟通';
    markVisible(btn1);
    detail1.append(title1, bossAttr1, btn1);
    document.body.appendChild(detail1);

    const adapter = new BossAdapter();
    const jobs = adapter.scanVisibleJobs();
    const res1 = await adapter.openJobDetail(jobs[0], new AbortController().signal);
    expect(res1.matched).toBe(true);
    expect(res1.alreadyCommunicated).toBe(false);
    expect(res1.notice).toContain('至顶科技');
    expect(res1.notice).toContain('国科云腾');

    // Source B: a.more-job-desc[href*="/job_detail/..."]
    detail1.removeAttribute('data-jobid');
    title1.textContent = '前端开发实习生';
    bossAttr1.textContent = '代招HR公司 · 招聘专员';
    const moreLink = document.createElement('a');
    moreLink.className = 'more-job-desc';
    moreLink.setAttribute('href', '/job_detail/jid-agency-2.html?ka=detail');
    moreLink.textContent = '查看更多信息';
    detail1.appendChild(moreLink);

    const res2 = await adapter.openJobDetail(jobs[1], new AbortController().signal);
    expect(res2.matched).toBe(true);
    expect(res2.notice).toContain('某品牌科技');
    expect(res2.notice).toContain('代招HR公司');
  });

  it('BUG-5 #2 (ID hard veto): rejects mismatch when both job IDs exist and conflict, prioritizing ID mismatch diagnostic', async () => {
    const card = createJobCard({
      jid: 'expected-id-1',
      title: 'React 前端开发',
      company: '星河科技',
    });
    document.body.appendChild(card);

    createDetailPane({
      jid: 'stale-id-999',
      title: 'React 前端开发',
      company: '星河科技',
      chatText: '立即沟通',
    });

    const adapter = new BossAdapter();
    const [job] = adapter.scanVisibleJobs();
    const promise = adapter.openJobDetail(job, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(5000);
    const result = await promise;

    expect(result.matched).toBe(false);
    expect(result.reason).toContain('职位ID失配');
    expect(result.reason).toContain('expected-id-1');
    expect(result.reason).toContain('stale-id-999');
  });

  it('BUG-5 #3 (Tier 3 Option A1): allows controlled pass with notice when no jobId is present and both title (>=4) and company switched from a different previous job', async () => {
    // Card without jobId
    const card = document.createElement('li');
    card.className = 'job-card-wrapper';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'job-name';
    titleSpan.textContent = '周结深圳ai采集协助实习生';
    const compSpan = document.createElement('span');
    compSpan.className = 'company-name';
    compSpan.textContent = '至顶科技';
    card.append(titleSpan, compSpan);
    document.body.appendChild(card);

    // Previous detail shows a completely different job
    const { titleEl, companyEl } = createDetailPane({
      title: '前端开发工程师',
      company: '星河科技 · 招聘经理',
      chatText: '立即沟通',
    });

    card.addEventListener('click', () => {
      setTimeout(() => {
        titleEl.textContent = '周结深圳ai采集协助实习生';
        if (companyEl) {
          companyEl.textContent = '国科云腾 · 人才鉴别官';
        }
      }, 250);
    });

    const adapter = new BossAdapter();
    const [job] = adapter.scanVisibleJobs();
    const promise = adapter.openJobDetail(job, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(600);
    const result = await promise;

    expect(result.matched).toBe(true);
    expect(result.alreadyCommunicated).toBe(false);
    expect(result.notice).toContain('无职位 ID');
    expect(result.notice).toContain('至顶科技');
    expect(result.notice).toContain('国科云腾');
  });

  it('BUG-5 #4 (BUG-1 zero regression): keeps failing closed on same-title different-company preloaded/stale detail without jobId', async () => {
    const card = document.createElement('li');
    card.className = 'job-card-wrapper';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'job-name';
    titleSpan.textContent = '前端开发实习生';
    const compSpan = document.createElement('span');
    compSpan.className = 'company-name';
    compSpan.textContent = '目标科技';
    card.append(titleSpan, compSpan);
    document.body.appendChild(card);

    // Preloaded detail has exact same title but different company, no jobId
    createDetailPane({
      title: '前端开发实习生',
      company: '其他旧公司 · 招聘经理',
      chatText: '立即沟通',
    });

    const adapter = new BossAdapter();
    const [job] = adapter.scanVisibleJobs();
    const promise = adapter.openJobDetail(job, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(5000);
    const result = await promise;

    expect(result.matched).toBe(false);
    expect(result.reason).toContain('公司名或职位标识失配');
    expect(result.reason).toContain('标题变化:否');
    expect(result.reason).toContain('公司变化:否');
  });

  it('BUG-5 #5: safely strips HR/funding suffixes without corrupting internal middle dots or matching role words', () => {
    expect(stripDetailCompanySuffix('国科云腾 · 人才鉴别官')).toBe('国科云腾');
    expect(stripDetailCompanySuffix('法本 · 招聘经理')).toBe('法本');
    expect(stripDetailCompanySuffix('xx公司·HRBP')).toBe('xx公司');
    expect(stripDetailCompanySuffix('xx科技 | 招聘专家')).toBe('xx科技');
    expect(stripDetailCompanySuffix('A·O·史密斯 · 招聘经理')).toBe('A·O·史密斯');
    expect(stripDetailCompanySuffix('麦当劳·中国')).toBe('麦当劳·中国');

    expect(isCompanyMatched('法本 · 招聘经理', '法本')).toBe(true);
    expect(isCompanyMatched('法本 · 招聘经理', '北京法本信息技术有限公司')).toBe(true);
    expect(isCompanyMatched('xx公司·HRBP', 'xx公司')).toBe(true);
    expect(isCompanyMatched('xx科技 | 招聘专家', 'xx科技')).toBe(true);
    expect(isCompanyMatched('A·O·史密斯 · 招聘经理', 'A·O·史密斯')).toBe(true);
    expect(isCompanyMatched('麦当劳·中国', '麦当劳·中国')).toBe(true);
    expect(isCompanyMatched('无关公司 · 咨询顾问', '咨询')).toBe(false);
  });

  it('BUG-5 #6: timeout diagnostic reason includes stripped company, ID status, and title/company change flags', async () => {
    const card = createJobCard({
      jid: 'diag-exp-1',
      title: 'Next.js 全栈实习生',
      company: '至顶科技',
    });
    document.body.appendChild(card);

    createDetailPane({
      title: '前端开发工程师',
      company: '国科云腾 · 人才鉴别官',
      chatText: '立即沟通',
    });

    const adapter = new BossAdapter();
    const [job] = adapter.scanVisibleJobs();
    const promise = adapter.openJobDetail(job, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(5000);
    const result = await promise;

    expect(result.matched).toBe(false);
    expect(result.reason).toContain('ID(期望:diag-exp-1/实际:无)');
    expect(result.reason).toContain('标题变化:');
    expect(result.reason).toContain('公司变化:');
  });
});
