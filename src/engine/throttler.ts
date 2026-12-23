import { MAX_DELAY_CEILING_MS, MIN_DELAY_FLOOR_MS } from '../shared/constants';

export class AbortError extends Error {
  constructor(message = 'Operation aborted') {
    super(message);
    this.name = 'AbortError';
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new AbortError());
  }
  if (ms <= 0) {
    return Promise.resolve();
  }

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AbortError());
    };

    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);

    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export interface ThrottlerOptions {
  random?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

/**
 * 限速节流器：强制校验随机延迟下限不低于 MIN_DELAY_FLOOR_MS (2000ms)。
 */
export class Throttler {
  private readonly random: () => number;
  private readonly sleepImpl: (ms: number, signal?: AbortSignal) => Promise<void>;

  constructor(options: ThrottlerOptions = {}) {
    this.random = options.random ?? Math.random;
    this.sleepImpl = options.sleep ?? sleepAbortable;
  }

  computeDelayMs(minDelayMs: number, maxDelayMs: number): number {
    const safeMin = Math.min(
      MAX_DELAY_CEILING_MS,
      Math.max(MIN_DELAY_FLOOR_MS, Math.round(Number.isFinite(minDelayMs) ? minDelayMs : MIN_DELAY_FLOOR_MS)),
    );
    const safeMax = Math.min(
      MAX_DELAY_CEILING_MS,
      Math.max(safeMin, Math.round(Number.isFinite(maxDelayMs) ? maxDelayMs : safeMin)),
    );
    const ratio = Math.min(1, Math.max(0, this.random()));
    return Math.round(safeMin + (safeMax - safeMin) * ratio);
  }

  async waitNext(minDelayMs: number, maxDelayMs: number, signal?: AbortSignal): Promise<number> {
    const delayMs = this.computeDelayMs(minDelayMs, maxDelayMs);
    await this.sleepImpl(delayMs, signal);
    return delayMs;
  }
}
