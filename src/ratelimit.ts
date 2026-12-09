// Counting attempts per address, and finding out which address a request really came from.

/**
 * The address of the person making a request.
 * With no proxy in front of the server, only the socket address can be trusted.
 * Behind N proxies, each proxy adds the address it saw to the END of X-Forwarded-For,
 * so the Nth entry from the right is the real visitor. Anything further left was written by the visitor.
 */
export function addressOf(remote: string | undefined, forwarded: string | string[] | undefined, hops: number): string {
  const socket = remote || 'unknown';
  if (hops <= 0) return socket;
  const list = String(Array.isArray(forwarded) ? forwarded.join(',') : forwarded ?? '').split(',').map(s => s.trim()).filter(Boolean);
  return list[list.length - hops] || socket;
}

/** Remembers recent hits per key, and never holds more than `cap` keys. */
export class Limiter {
  private hits = new Map<string, number[]>();
  constructor(readonly max: number, private windowMs = 600_000, private cap = 5000) {}

  private recent(key: string, now: number) { return (this.hits.get(key) ?? []).filter(t => now - t < this.windowMs); }
  count(key: string) { return this.recent(key, Date.now()).length; }
  blocked(key: string) { return this.count(key) >= this.max; }

  /** Records a hit and says whether it is allowed. Hits over the limit are refused and not recorded. */
  hit(key: string): boolean {
    if (this.blocked(key)) return false;
    this.fail(key);
    return true;
  }

  /** Records a hit whatever the limit is (used for wrong passwords). */
  fail(key: string) {
    const now = Date.now();
    const list = [...this.recent(key, now), now];
    this.hits.delete(key); // so the newest keys sit at the end of the map
    this.hits.set(key, list);
    if (this.hits.size > this.cap) this.shrink(now);
  }

  private shrink(now: number) {
    for (const [key, list] of this.hits) if (!list.some(t => now - t < this.windowMs)) this.hits.delete(key);
    for (const key of this.hits.keys()) { if (this.hits.size <= this.cap) break; this.hits.delete(key); }
  }

  get size() { return this.hits.size; }
}
