import { describe, expect, it } from 'vitest';
import { evaluateSalaryRule, parseSalaryText } from '../src/engine/salaryParser';
import type { SalaryFilterConfig } from '../src/shared/filterTypes';

describe('salaryParser', () => {
  it('parses daily internship salary formats accurately', () => {
    expect(parseSalaryText('150-200元/天')).toEqual({
      unit: 'daily',
      min: 150,
      max: 200,
      raw: '150-200元/天',
    });
    expect(parseSalaryText('200/天')).toEqual({
      unit: 'daily',
      min: 200,
      max: 200,
      raw: '200/天',
    });
    expect(parseSalaryText('180元/日')).toEqual({
      unit: 'daily',
      min: 180,
      max: 180,
      raw: '180元/日',
    });
    expect(parseSalaryText('150～200元/天')).toEqual({
      unit: 'daily',
      min: 150,
      max: 200,
      raw: '150～200元/天',
    });
  });

  it('parses full-time monthly K salary formats accurately', () => {
    expect(parseSalaryText('15-25K')).toEqual({
      unit: 'monthly_k',
      min: 15,
      max: 25,
      months: undefined,
      raw: '15-25K',
    });
    expect(parseSalaryText('12-18k·14薪')).toEqual({
      unit: 'monthly_k',
      min: 12,
      max: 18,
      months: 14,
      raw: '12-18k·14薪',
    });
    expect(parseSalaryText('10K')).toEqual({
      unit: 'monthly_k',
      min: 10,
      max: 10,
      months: undefined,
      raw: '10K',
    });
  });

  it('returns unknown for negotiable, hourly, annual, empty, or invalid text', () => {
    expect(parseSalaryText('面议').unit).toBe('unknown');
    expect(parseSalaryText('35元/时').unit).toBe('unknown');
    expect(parseSalaryText('20-30万/年').unit).toBe('unknown');
    expect(parseSalaryText('').unit).toBe('unknown');
    expect(parseSalaryText('待定').unit).toBe('unknown');
  });

  it('prevents cross-unit false skips and respects max_gte_min vs min_gte_min modes', () => {
    const baseCfg: SalaryFilterConfig = {
      enabled: true,
      minDailyYuan: 180,
      minMonthlyK: 20,
      rangeCompareMode: 'max_gte_min',
    };

    // max_gte_min: 150-200元/天 max=200 >= 180 -> allow
    expect(evaluateSalaryRule('150-200元/天', baseCfg, 'allow').action).toBe('allow');
    // max_gte_min: 120-160元/天 max=160 < 180 -> skip
    expect(evaluateSalaryRule('120-160元/天', baseCfg, 'allow').action).toBe('skip');

    // min_gte_min: 150-200元/天 min=150 < 180 -> skip
    expect(
      evaluateSalaryRule('150-200元/天', { ...baseCfg, rangeCompareMode: 'min_gte_min' }, 'allow')
        .action,
    ).toBe('skip');

    // Cross-unit protection: daily threshold only set -> monthly K job is allowed
    const dailyOnlyCfg: SalaryFilterConfig = {
      enabled: true,
      minDailyYuan: 200,
      minMonthlyK: null,
      rangeCompareMode: 'max_gte_min',
    };
    expect(evaluateSalaryRule('8-12K', dailyOnlyCfg, 'skip').action).toBe('allow');

    // Monthly threshold only set -> daily job is allowed
    const monthlyOnlyCfg: SalaryFilterConfig = {
      enabled: true,
      minDailyYuan: null,
      minMonthlyK: 20,
      rangeCompareMode: 'max_gte_min',
    };
    expect(evaluateSalaryRule('100-150元/天', monthlyOnlyCfg, 'skip').action).toBe('allow');

    // Unknown missingFieldPolicy
    expect(evaluateSalaryRule('面议', baseCfg, 'allow')).toMatchObject({
      action: 'allow',
      warning: expect.stringContaining('未解析到有效薪资'),
    });
    expect(evaluateSalaryRule('面议', baseCfg, 'skip').action).toBe('skip');
  });
});
