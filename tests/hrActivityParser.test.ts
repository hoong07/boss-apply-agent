import { describe, expect, it } from 'vitest';
import { parseHrActivity } from '../src/engine/hrActivityParser';

describe('hrActivityParser', () => {
  it('maps all activity gradient texts to exact numeric ranks', () => {
    expect(parseHrActivity('刚刚活跃')?.rank).toBe(1);
    expect(parseHrActivity('在线')?.rank).toBe(1);
    expect(parseHrActivity('当前在线')?.rank).toBe(1);

    expect(parseHrActivity('今日活跃')?.rank).toBe(2);
    expect(parseHrActivity('今天活跃')?.rank).toBe(2);

    expect(parseHrActivity('3日内活跃')?.rank).toBe(3);
    expect(parseHrActivity('近3日活跃')?.rank).toBe(3);

    expect(parseHrActivity('本周活跃')?.rank).toBe(4);
    expect(parseHrActivity('近7日活跃')?.rank).toBe(4);
    expect(parseHrActivity('7日内活跃')?.rank).toBe(4);

    expect(parseHrActivity('2周内活跃')?.rank).toBe(5);
    expect(parseHrActivity('半月内活跃')?.rank).toBe(5);
    expect(parseHrActivity('近14日活跃')?.rank).toBe(5);

    expect(parseHrActivity('本月活跃')?.rank).toBe(6);
    expect(parseHrActivity('近30日活跃')?.rank).toBe(6);

    expect(parseHrActivity('2个月内活跃')?.rank).toBe(7);
    expect(parseHrActivity('3个月内活跃')?.rank).toBe(7);
    expect(parseHrActivity('半年前活跃')?.rank).toBe(7);
    expect(parseHrActivity('半年内活跃')?.rank).toBe(7);
  });

  it('returns null for empty or unrecognized text', () => {
    expect(parseHrActivity('')).toBeNull();
    expect(parseHrActivity(undefined)).toBeNull();
    expect(parseHrActivity('HR · 技术总监')).toBeNull();
    expect(parseHrActivity('北京·海淀区')).toBeNull();
  });
});
