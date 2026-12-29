import type { LoginRateLimiter } from './interfaces.js';

interface AttemptWindow {
  count: number;
  resetAt: number;
}

export class MemoryLoginRateLimiter implements LoginRateLimiter {
  private readonly buckets = new Map<string, AttemptWindow>();

  constructor(
    private readonly maxAttempts: number,
    private readonly windowMs: number,
  ) {}

  isBlocked(key: string, now: number): boolean {
    const bucket = this.buckets.get(key);
    if (!bucket) return false;
    if (now >= bucket.resetAt) {
      this.buckets.delete(key);
      return false;
    }
    return bucket.count >= this.maxAttempts;
  }

  recordFailure(key: string, now: number): void {
    const existing = this.buckets.get(key);
    if (!existing || now >= existing.resetAt) {
      this.buckets.set(key, { count: 1, resetAt: now + this.windowMs });
      return;
    }
    existing.count += 1;
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }
}
