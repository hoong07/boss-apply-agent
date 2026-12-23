import { STORAGE_KEYS } from '../shared/constants';
import type { ApplyRecord } from '../shared/types';
import type { StorageAdapter } from './storageAdapter';

type AppliedRecordMap = Record<string, ApplyRecord>;

const DAY_MS = 24 * 60 * 60 * 1000;

export class AppliedRepo {
  constructor(
    private readonly storage: StorageAdapter,
    private readonly now: () => number = () => Date.now(),
  ) {}

  private async readMap(): Promise<AppliedRecordMap> {
    const data = await this.storage.get<AppliedRecordMap>(STORAGE_KEYS.APPLIED_RECORDS);
    return data && typeof data === 'object' ? { ...data } : {};
  }

  private async writeMap(records: AppliedRecordMap): Promise<void> {
    await this.storage.set(STORAGE_KEYS.APPLIED_RECORDS, records);
  }

  async has(jobKey: string, expireDays?: number): Promise<boolean> {
    const records = await this.readMap();
    const entry = records[jobKey];
    if (!entry) {
      return false;
    }
    if (typeof expireDays === 'number' && expireDays > 0) {
      const cutoff = this.now() - expireDays * DAY_MS;
      if (entry.appliedAt < cutoff) {
        return false;
      }
    }
    return true;
  }

  async markApplied(record: ApplyRecord): Promise<void> {
    const records = await this.readMap();
    records[record.jobKey] = { ...record };
    await this.writeMap(records);
  }

  async list(): Promise<ApplyRecord[]> {
    const records = await this.readMap();
    return Object.values(records).sort((a, b) => b.appliedAt - a.appliedAt);
  }

  async count(): Promise<number> {
    const records = await this.readMap();
    return Object.keys(records).length;
  }

  async purgeExpired(expireDays: number, referenceNow: number = this.now()): Promise<number> {
    const safeDays = Math.max(1, Math.round(expireDays));
    const cutoff = referenceNow - safeDays * DAY_MS;
    const records = await this.readMap();
    let removed = 0;

    for (const [key, record] of Object.entries(records)) {
      if (typeof record.appliedAt !== 'number' || record.appliedAt < cutoff) {
        delete records[key];
        removed += 1;
      }
    }

    if (removed > 0) {
      await this.writeMap(records);
    }
    return removed;
  }

  async clear(): Promise<void> {
    await this.storage.remove(STORAGE_KEYS.APPLIED_RECORDS);
  }
}
