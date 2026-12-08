import { afterEach, describe, expect, it, vi } from 'vitest';
import { CooldownTracker, orderCandidates } from '../../src/runtime/failover.js';

describe('failover engine (orderCandidates + CooldownTracker)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('orders by priority descending, shuffles equal-priority ties, and never mutates input', () => {
    const input = [
      { id: 'low', priority: 10 },
      { id: 'high-a', priority: 100 },
      { id: 'mid', priority: 50 },
      { id: 'high-b', priority: 100 },
    ] as const;

    const first = orderCandidates(input, { rng: () => 0 }).map((c) => c.id);
    const second = orderCandidates(input, { rng: () => 0.99 }).map((c) => c.id);

    expect(first).toEqual(['high-b', 'high-a', 'mid', 'low']);
    expect(second).toEqual(['high-a', 'high-b', 'mid', 'low']);
    expect(input.map((c) => c.id)).toEqual(['low', 'high-a', 'mid', 'high-b']);
  });

  it('skips cooling candidates and restores them once cooldown expires', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));

    const cooldowns = new CooldownTracker();
    const items = [
      { id: 'primary', priority: 100 },
      { id: 'backup', priority: 50 },
    ];

    cooldowns.coolDown('primary', 30_000);
    expect(cooldowns.isCooling('primary')).toBe(true);
    expect(orderCandidates(items, { cooldowns }).map((c) => c.id)).toEqual(['backup']);

    vi.advanceTimersByTime(30_000);
    expect(cooldowns.isCooling('primary')).toBe(false);
    expect(orderCandidates(items, { cooldowns }).map((c) => c.id)).toEqual(['primary', 'backup']);
  });

  it('supports manual reset() and ignores non-positive cooldown durations', () => {
    const cooldowns = new CooldownTracker();
    cooldowns.coolDown('a', 0);
    expect(cooldowns.isCooling('a')).toBe(false);

    cooldowns.coolDown('a', 60_000);
    expect(cooldowns.isCooling('a')).toBe(true);
    cooldowns.reset('a');
    expect(cooldowns.isCooling('a')).toBe(false);
  });
});
