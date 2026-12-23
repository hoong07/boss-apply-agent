import type { RiskSignal } from '../shared/types';

export class CircuitBreaker {
  private consecutiveFailures = 0;
  private trippedSignal: RiskSignal | null = null;

  constructor(
    private maxConsecutiveFailures = 3,
    private readonly now: () => number = () => Date.now(),
  ) {}

  setThreshold(maxConsecutiveFailures: number): void {
    this.maxConsecutiveFailures = Math.max(1, Math.round(maxConsecutiveFailures));
  }

  getConsecutiveFailures(): number {
    return this.consecutiveFailures;
  }

  getTrippedSignal(): RiskSignal | null {
    return this.trippedSignal;
  }

  isTripped(): boolean {
    return this.trippedSignal !== null;
  }

  tripOnRisk(signal: RiskSignal): RiskSignal {
    this.trippedSignal = { ...signal };
    return this.trippedSignal;
  }

  recordSuccess(): void {
    this.consecutiveFailures = 0;
  }

  recordFailure(reason: string): RiskSignal | null {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.maxConsecutiveFailures) {
      const signal: RiskSignal = {
        kind: 'consecutive_failures',
        reason: `连续 ${this.consecutiveFailures} 次投递失败（最近原因：${reason}），已自动熔断保护`,
        detectedAt: this.now(),
      };
      this.trippedSignal = signal;
      return signal;
    }
    return null;
  }

  reset(): void {
    this.consecutiveFailures = 0;
    this.trippedSignal = null;
  }
}
