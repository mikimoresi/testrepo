/**
 * Generic priority + equal-tier random shuffle + cooldown failover engine.
 *
 * Used by the multi-provider LLM router (`models.ts`) to spread load across
 * equal-priority models and skip recently rate-limited (429) providers.
 */

export interface FailoverCandidate {
  id: string;
  /** Higher number = tried first. Ties are randomly shuffled to spread load. */
  priority: number;
}

/**
 * Tracks temporary cooldown windows for candidates that recently failed
 * (e.g. rate-limited API endpoint or unreachable transport).
 */
export class CooldownTracker {
  private readonly untilMs = new Map<string, number>();

  coolDown(id: string, durationMs: number): void {
    if (durationMs <= 0) return;
    this.untilMs.set(id, Date.now() + durationMs);
  }

  isCooling(id: string): boolean {
    const until = this.untilMs.get(id);
    if (until === undefined) return false;
    if (until <= Date.now()) {
      this.untilMs.delete(id);
      return false;
    }
    return true;
  }

  reset(id: string): void {
    this.untilMs.delete(id);
  }

  clear(): void {
    this.untilMs.clear();
  }
}

export interface OrderOptions {
  cooldowns?: CooldownTracker;
  /** Injectable PRNG returning [0, 1) for deterministic tests. */
  rng?: () => number;
}

/**
 * Filters out cooling candidates, sorts by priority descending, and applies
 * Fisher-Yates shuffle inside each equal-priority tier. Never mutates input.
 */
export function orderCandidates<T extends FailoverCandidate>(
  candidates: readonly T[],
  options: OrderOptions = {},
): T[] {
  const cooldowns = options.cooldowns;
  const rng = options.rng ?? Math.random;

  const tiers = new Map<number, T[]>();
  for (const candidate of candidates) {
    if (cooldowns?.isCooling(candidate.id)) continue;
    const bucket = tiers.get(candidate.priority);
    if (bucket) bucket.push(candidate);
    else tiers.set(candidate.priority, [candidate]);
  }

  const sortedPriorities = [...tiers.keys()].sort((a, b) => b - a);
  const ordered: T[] = [];

  for (const priority of sortedPriorities) {
    const bucket = tiers.get(priority)!;
    for (let i = bucket.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = bucket[i]!;
      bucket[i] = bucket[j]!;
      bucket[j] = tmp;
    }
    ordered.push(...bucket);
  }

  return ordered;
}
