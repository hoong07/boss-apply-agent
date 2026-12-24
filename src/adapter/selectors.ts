import type { RiskSignalKind } from '../shared/types';

/**
 * Boss 直聘页面 DOM 选择器唯一维护入口。
 * 当站点前端改版时，仅需在此表增补候选选择器即可，无需改动核心状态机。
 */
export const BOSS_SELECTORS = {
  jobCard: [
    '.job-card-wrapper',
    '.job-card-box',
    'li.job-card-wrapper',
    '.search-job-result li.job-card-wrapper',
    '[ka^="search_list_"]',
  ],
  jobTitle: [
    '.job-name',
    '.job-title .job-name',
    '.job-title',
    'a.job-card-left .job-name',
    '[class*="job-name"]',
  ],
  companyName: [
    '.company-name a',
    '.company-name',
    '.boss-name',
    '[class*="company-name"]',
  ],
  salary: ['.salary', '.job-salary', '[class*="salary"]'],
  cardSalary: [
    '.salary',
    '.job-salary',
    '.job-info .salary',
    '[class*="salary"]',
  ],
  city: ['.job-area', '.job-area-wrapper', '[class*="job-area"]'],
  jobLink: [
    'a.job-card-left',
    'a.job-name',
    'a[href*="/job_detail/"]',
    'a[href*="encryptJobId"]',
  ],
  detailJobLink: [
    'a.more-job-desc',
    '.more-job-desc a',
    'a[href*="/job_detail/"]',
    'a[href*="encryptJobId"]',
    '[data-url*="jobId"]',
    '[data-url*="encryptJobId"]',
  ],
  cardChatButton: [
    '.start-chat-btn',
    'a.btn-startchat',
    'button.btn-startchat',
    '[class*="start-chat"]',
    '[class*="btn-startchat"]',
  ],
  detailContainer: [
    '.job-detail-box',
    '.job-detail-container',
    '.job-detail-body',
    '.job-detail-section',
  ],
  detailTitle: [
    '.job-detail-header .name',
    '.job-name',
    '.name',
    'h1',
  ],
  detailCompany: [
    '.job-detail-header .company-name',
    '.sider-company .company-info a',
    '.company-name a',
    '.company-name',
    '.boss-info-attr',
  ],
  detailChatButton: [
    '.job-detail-op .op-btn-chat',
    '.op-btn.op-btn-chat',
    '.op-btn-chat',
    '.btn-container .btn-startchat',
    'a.btn-startchat',
    'button.btn-startchat',
    '[class*="op-btn-chat"]',
    '[class*="btn-startchat"]',
  ],
  detailHrActive: [
    '.boss-active-time',
    '.job-boss-info .boss-active-time',
    '.boss-info-attr .boss-active-time',
    '.boss-active-status',
    '[class*="boss-active"]',
    '[class*="active-time"]',
  ],
  detailBossInfo: [
    '.job-boss-info',
    '.boss-info-attr',
    '.job-detail-header',
    '.detail-header',
  ],
  detailDescription: [
    '.job-sec-text',
    '.job-detail-section .desc',
    '.job-detail-body .desc',
    '.detail-content .text',
    '.job-description',
    '[class*="job-sec-text"]',
  ],
  listScrollContainer: [
    '.search-job-result',
    '.job-list-box',
    '.rec-job-list',
    '.job-list-container',
  ],
  dialogContainers: [
    '.greet-boss-dialog',
    '[class*="greet-boss"]',
    '.boss-dialog__wrapper',
    '.boss-dialog__body',
    '.boss-dialog',
    '.boss-popup__wrapper',
    '.boss-layer__wrapper',
    '.dialog-container',
    '.dialog-box',
    '.dialog-wrap',
    '.dialog-layer',
    '[role="dialog"]',
    '[aria-modal="true"]',
    '.modal-wrap',
  ],
  dialogStayButtons: [
    '.cancel-btn',
    '.btn-cancel',
    '.boss-popup__close',
    '.icon-close',
    '.close',
  ],
} as const;

export const BOSS_JOB_LIST_PATH_PATTERNS: readonly RegExp[] = [
  /^\/web\/geek\/job(?:s)?(?:\/|$)/i,
  /^\/web\/geek\/recommend(?:\/|$)/i,
  /^\/c\d+.*\/?$/i,
];

export const START_CHAT_TEXTS = ['立即沟通', '打招呼'] as const;
export const ALREADY_CHAT_TEXTS = ['继续沟通', '已沟通'] as const;
export const STAY_ON_PAGE_TEXTS = ['留在此页', '继续浏览', '我知道了', '取消'] as const;
export const GREET_SUCCESS_STRONG_TEXTS = ['已向boss发送', '已发送招呼'] as const;
export const GREET_SUCCESS_AUX_PAIR = ['留在此页', '继续沟通'] as const;
export const GREET_SUCCESS_TEXTS = GREET_SUCCESS_STRONG_TEXTS;

export const RISK_URL_RULES: ReadonlyArray<{
  keyword: string;
  kind: RiskSignalKind;
  reason: string;
}> = [
  { keyword: 'verify-slider', kind: 'slider', reason: '页面跳转至滑块安全验证页，请人工完成校验' },
  { keyword: 'safe/verify', kind: 'captcha', reason: '页面跳转至安全校验页，请人工接管' },
  { keyword: 'security-check', kind: 'abnormal_access', reason: '页面触发安全检查，请人工接管' },
  { keyword: 'captcha', kind: 'captcha', reason: '页面触发图形验证码，请人工接管' },
  { keyword: '/web/user/', kind: 'login_required', reason: '检测到登录页或登录态失效，请重新登录' },
];

export const RISK_TEXT_RULES: ReadonlyArray<{
  keywords: readonly string[];
  kind: RiskSignalKind;
  reason: string;
}> = [
  {
    keywords: ['沟通已达上限', '今日沟通', '今日打招呼', '沟通次数已达上限', '打招呼已达上限'],
    kind: 'daily_limit',
    reason: '检测到今日沟通次数已达平台上限，已自动停止',
  },
  {
    keywords: ['滑块', '向右滑动', '拖动滑块'],
    kind: 'slider',
    reason: '检测到滑块校验弹窗，请人工完成验证',
  },
  {
    keywords: ['安全校验', '安全验证', '人机验证', '图形验证', '请完成验证', '验证码'],
    kind: 'captcha',
    reason: '检测到安全验证弹窗，请人工完成验证',
  },
  {
    keywords: ['操作频繁', '访问过于频繁', '休息一下'],
    kind: 'rate_limit',
    reason: '检测到平台提示操作频繁，已立即熔断',
  },
  {
    keywords: ['异常访问', '当前环境存在风险', '账号异常'],
    kind: 'abnormal_access',
    reason: '检测到异常访问风控提示，已立即熔断',
  },
  {
    keywords: ['请登录', '扫码登录', '登录失效', '登录后查看', '登录/注册'],
    kind: 'login_required',
    reason: '检测到未登录或登录失效弹窗，请先手动登录',
  },
];
