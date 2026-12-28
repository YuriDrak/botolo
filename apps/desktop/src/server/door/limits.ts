/**
 * How often a login (or a setup token) may be tried. Each address (an IPv6 /64 as one) has a few tries that come back
 * with time, and everyone together has a larger number, so many addresses don't add up to many guesses. Nothing is ever
 * locked: tries always come back, and a browser that has signed in before (`known`) doesn't count against everyone's,
 * so a flood of strangers can't keep the owner out of it.
 */
import { addressKey } from '@appubot/protocol';

interface Bucket { left: number; at: number }
interface Rate { burst: number; everyMs: number }

const PER_ADDRESS: Rate = { burst: 5, everyMs: 2 * 60_000 };
const EVERYONE: Rate = { burst: 30, everyMs: 20_000 };
/** addresses remembered; past it new ones share one bucket */
const MAX_KEYS = 10_000;

export class TryLimits {
  private buckets = new Map<string, Bucket>();
  private all: Bucket = { left: EVERYONE.burst, at: 0 };

  constructor(private now: () => number) { this.all.at = now(); }

  private refill(b: Bucket, r: Rate): Bucket {
    const now = this.now();
    b.left = Math.min(r.burst, b.left + Math.max(0, now - b.at) / r.everyMs);
    b.at = now;
    return b;
  }

  private bucket(key: string): Bucket {
    let b = this.buckets.get(key);
    if (!b && this.buckets.size >= MAX_KEYS) {
      for (const [k, x] of this.buckets) if (this.refill(x, PER_ADDRESS).left >= PER_ADDRESS.burst) this.buckets.delete(k);
      if (this.buckets.size >= MAX_KEYS) { key = 'others'; b = this.buckets.get(key); }
    }
    if (!b) this.buckets.set(key, b = { left: PER_ADDRESS.burst, at: this.now() });
    return this.refill(b, PER_ADDRESS);
  }

  /**
   * Counts a try before it is looked at (so many at once count too). `wait`: too many, seconds until the next one.
   * `giveBack` when it was right.
   */
  take(address: string, known?: string): { wait: number; giveBack(): void } {
    const one = this.bucket(known ? `known:${known}` : addressKey(address));
    const all = known ? null : this.refill(this.all, EVERYONE);
    const wait = Math.max((1 - one.left) * PER_ADDRESS.everyMs, all ? (1 - all.left) * EVERYONE.everyMs : 0);
    if (wait > 0) return { wait: Math.ceil(wait / 1000), giveBack: () => undefined };
    one.left--;
    if (all) all.left--;
    return { wait: 0, giveBack: () => { one.left++; if (all) all.left++; } };
  }
}
