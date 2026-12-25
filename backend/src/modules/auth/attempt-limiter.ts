/**
 * Counts attempts per key in this process. The web app reaches the API through a proxy,
 * so a client address would be shared by everyone. Keys are account emails instead.
 */
export class AttemptLimiter {
  private readonly entries = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly max: number, private readonly windowMs: number, private readonly maxKeys = 10_000) {}

  blocked(key: string) {
    const entry = this.entries.get(key);
    return Boolean(entry && entry.resetAt > Date.now() && entry.count >= this.max);
  }

  add(key: string) {
    const now = Date.now();
    const entry = this.entries.get(key);
    if (entry && entry.resetAt > now) {
      entry.count++;
      return;
    }
    this.entries.delete(key);
    if (this.entries.size >= this.maxKeys) {
      for (const [k, v] of this.entries) if (v.resetAt <= now) this.entries.delete(k);
      if (this.entries.size >= this.maxKeys) this.entries.delete(this.entries.keys().next().value!);
    }
    this.entries.set(key, { count: 1, resetAt: now + this.windowMs });
  }

  clear(key: string) { this.entries.delete(key); }
}
