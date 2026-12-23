import { describe, expect, it } from 'vitest';
import { AppliedRepo } from '../src/storage/appliedRepo';
import { MemoryStorageAdapter } from '../src/storage/storageAdapter';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('AppliedRepo', () => {
  it('stores, checks, lists, and clears applied records', async () => {
    let fakeNow = 1_700_000_000_000;
    const repo = new AppliedRepo(new MemoryStorageAdapter(), () => fakeNow);

    expect(await repo.has('boss:1')).toBe(false);
    expect(await repo.count()).toBe(0);

    await repo.markApplied({
      jobKey: 'boss:1',
      title: 'React 前端',
      company: 'A公司',
      appliedAt: fakeNow,
    });
    fakeNow += 1000;
    await repo.markApplied({
      jobKey: 'boss:2',
      title: 'TypeScript 工程师',
      company: 'B公司',
      appliedAt: fakeNow,
    });

    expect(await repo.has('boss:1')).toBe(true);
    expect(await repo.count()).toBe(2);

    const list = await repo.list();
    expect(list.map((r) => r.jobKey)).toEqual(['boss:2', 'boss:1']);

    await repo.clear();
    expect(await repo.count()).toBe(0);
    expect(await repo.has('boss:1')).toBe(false);
  });

  it('purges expired records while preserving unexpired ones', async () => {
    const baseNow = 1_700_000_000_000;
    const repo = new AppliedRepo(new MemoryStorageAdapter(), () => baseNow);

    await repo.markApplied({
      jobKey: 'boss:old',
      title: '旧职位',
      company: '旧公司',
      appliedAt: baseNow - 35 * DAY_MS,
    });
    await repo.markApplied({
      jobKey: 'boss:fresh',
      title: '新职位',
      company: '新公司',
      appliedAt: baseNow - 5 * DAY_MS,
    });

    expect(await repo.has('boss:old', 30)).toBe(false);
    expect(await repo.has('boss:fresh', 30)).toBe(true);

    const removed = await repo.purgeExpired(30, baseNow);
    expect(removed).toBe(1);
    expect(await repo.count()).toBe(1);
    expect(await repo.has('boss:old')).toBe(false);
    expect(await repo.has('boss:fresh')).toBe(true);
  });
});
