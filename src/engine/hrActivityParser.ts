import type { ParsedHrActivity } from '../shared/filterTypes';

const HR_ACTIVITY_RULES: ReadonlyArray<{
  rank: number;
  label: string;
  pattern: RegExp;
}> = [
  { rank: 1, label: '刚刚活跃/在线', pattern: /刚刚活跃|当前在线|在线/ },
  { rank: 2, label: '今日活跃', pattern: /今日活跃|今天活跃/ },
  { rank: 3, label: '3日内活跃', pattern: /(?:近)?3日内?活跃|三天内活跃/ },
  { rank: 4, label: '本周活跃', pattern: /本周活跃|(?:近)?7日内?活跃|七天内活跃/ },
  { rank: 5, label: '2周内活跃', pattern: /(?:近)?(?:2|两)周内活跃|半月内活跃|(?:近)?14日内?活跃/ },
  { rank: 6, label: '本月活跃', pattern: /本月活跃|(?:近)?30日内?活跃|近一月活跃/ },
  { rank: 7, label: '较久未活跃', pattern: /[23]个月内活跃|两三个月内活跃|半年前活跃|半年内活跃/ },
];

/**
 * 解析 Boss 详情区 HR 活跃度文案：
 * 1: 刚刚活跃/在线/当前在线
 * 2: 今日活跃/今天活跃
 * 3: 3日内活跃/近3日活跃
 * 4: 本周活跃/近7日活跃/7日内活跃
 * 5: 2周内活跃/半月内活跃/近14日活跃
 * 6: 本月活跃/近30日活跃
 * 7: 2个月内/3个月内/半年前/半年内活跃
 * 未读到或无法识别返回 null
 */
export function parseHrActivity(raw?: string | null): ParsedHrActivity | null {
  const cleaned = (raw ?? '').replace(/\s+/g, '').trim();
  if (!cleaned) {
    return null;
  }
  for (const rule of HR_ACTIVITY_RULES) {
    if (rule.pattern.test(cleaned)) {
      return {
        rank: rule.rank,
        label: rule.label,
        raw: (raw ?? '').trim(),
      };
    }
  }
  return null;
}

export function looksLikeHrActivityText(raw?: string | null): boolean {
  return parseHrActivity(raw) !== null;
}
