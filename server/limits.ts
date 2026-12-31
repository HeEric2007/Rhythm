import type { IncomingMessage } from 'node:http';
import { isIPv6 } from 'node:net';

/** Allows `max` hits per key in any window of `windowMs`. */
export class RateLimiter {
  readonly max: number;
  readonly windowMs: number;
  #hits = new Map<string, number[]>();

  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }

  /** Records a hit. Returns 0 when allowed, otherwise the ms until the next one is. */
  take(key: string, now = Date.now()): number {
    if (this.#hits.size > 10_000) this.#sweep(now);
    const recent = (this.#hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    const allowed = recent.length < this.max;
    if (allowed) recent.push(now);
    this.#hits.set(key, recent);
    return allowed ? 0 : this.windowMs - (now - recent[0]);
  }

  #sweep(now: number): void {
    for (const [key, times] of this.#hits) {
      if (now - times[times.length - 1] >= this.windowMs) this.#hits.delete(key);
    }
  }
}

/** TRUST_PROXY: unset/0/false = none, true = 1, or the number of proxies in front of the server. */
export function proxyHops(value = process.env.TRUST_PROXY): number {
  if (value === 'true') return 1;
  const hops = Number(value);
  return Number.isInteger(hops) && hops > 0 ? hops : 0;
}

/** The address to rate limit by. IPv6 is cut to its /64, as one person usually has all of it. */
export function clientKey(req: IncomingMessage, hops: number): string {
  let ip = req.socket.remoteAddress ?? 'unknown';
  if (hops > 0) {
    // Only the entries added by our own proxies, at the end, can be trusted.
    const chain = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    ip = chain[Math.max(0, chain.length - hops)] ?? ip;
  }
  ip = ip.replace(/^::ffff:(?=\d+\.)/i, '');
  if (!isIPv6(ip)) return ip;
  const [head, tail] = ip.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return groups.slice(0, 4).join(':');
}
