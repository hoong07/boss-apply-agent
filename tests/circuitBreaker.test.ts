import { afterEach, describe, expect, it } from 'vitest';
import { BossAdapter } from '../src/adapter/bossAdapter';
import { CircuitBreaker } from '../src/engine/circuitBreaker';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('CircuitBreaker', () => {
  it('trips immediately on explicit risk signal', () => {
    const breaker = new CircuitBreaker(3, () => 1700000000000);
    const signal = breaker.tripOnRisk({
      kind: 'slider',
      reason: '检测到滑块验证',
      detectedAt: 1700000000000,
    });

    expect(breaker.isTripped()).toBe(true);
    expect(breaker.getTrippedSignal()?.kind).toBe('slider');
    expect(signal.reason).toContain('滑块');
  });

  it('trips when consecutive failures hit threshold and resets counter on success', () => {
    const breaker = new CircuitBreaker(3, () => 1700000000000);

    expect(breaker.recordFailure('超时 1')).toBeNull();
    expect(breaker.recordFailure('超时 2')).toBeNull();
    expect(breaker.getConsecutiveFailures()).toBe(2);

    breaker.recordSuccess();
    expect(breaker.getConsecutiveFailures()).toBe(0);
    expect(breaker.isTripped()).toBe(false);

    expect(breaker.recordFailure('失败 1')).toBeNull();
    expect(breaker.recordFailure('失败 2')).toBeNull();
    const tripped = breaker.recordFailure('失败 3');

    expect(tripped).not.toBeNull();
    expect(tripped?.kind).toBe('consecutive_failures');
    expect(breaker.isTripped()).toBe(true);

    breaker.reset();
    expect(breaker.isTripped()).toBe(false);
    expect(breaker.getConsecutiveFailures()).toBe(0);
  });
});

describe('BossAdapter risk signal detection', () => {
  it('detects visible risk modal keywords such as daily limit or slider verification', () => {
    const dialog = document.createElement('div');
    dialog.className = 'dialog-wrap';
    dialog.textContent = '提示：您今日沟通已达上限，请明天再试';
    dialog.getBoundingClientRect = () =>
      ({ width: 320, height: 180, top: 0, left: 0, right: 320, bottom: 180, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    document.body.appendChild(dialog);

    const adapter = new BossAdapter(() => 1700000000000);
    const signal = adapter.detectRiskSignal();

    expect(signal).not.toBeNull();
    expect(signal?.kind).toBe('daily_limit');
    expect(signal?.matchedText).toBe('沟通已达上限');
  });

  it('ignores hidden dialog nodes to avoid false risk pauses', () => {
    const dialog = document.createElement('div');
    dialog.className = 'dialog-wrap';
    dialog.style.display = 'none';
    dialog.textContent = '请完成滑块安全校验';
    document.body.appendChild(dialog);

    const adapter = new BossAdapter(() => 1700000000000);
    expect(adapter.detectRiskSignal()).toBeNull();
  });
});
