import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { CooldownTracker } from '../../src/runtime/failover.js';
import {
  buildFailoverOrder,
  parseModelsFile,
  resolveModelsWithEnv,
} from '../../src/runtime/models.js';

describe('models config & priority failover router', () => {
  it('validates config/models.example.json cleanly', () => {
    const raw = readFileSync(path.resolve(process.cwd(), 'config/models.example.json'), 'utf8');
    const parsed = parseModelsFile(JSON.parse(raw));

    expect(parsed.models['gemini-fast']?.provider).toBe('gemini');
    expect(parsed.models['gemini-fast']?.effort).toBe('low');
    expect(parsed.models['claude-haiku']?.provider).toBe('anthropic');
    expect(parsed.models['openai-mini']?.priority).toBe(80);
    expect(parsed.models['local-ollama']?.provider).toBe('ollama');
  });

  it('orders models by priority descending and shuffles equal-priority ties randomly', () => {
    const entries = {
      'gemini-fast': {
        provider: 'gemini' as const,
        model: 'gemini-2.5-flash-lite',
        effort: 'low' as const,
        priority: 100,
        enabled: true,
      },
      'claude-haiku': {
        provider: 'anthropic' as const,
        model: 'claude-haiku-5-5',
        effort: 'low' as const,
        priority: 100,
        enabled: true,
      },
      'openai-mini': {
        provider: 'openai' as const,
        model: 'gpt-4.1-mini',
        effort: 'medium' as const,
        priority: 80,
        enabled: true,
      },
      'local-ollama': {
        provider: 'ollama' as const,
        model: 'qwen2.5:3b',
        effort: 'none' as const,
        priority: 10,
        enabled: true,
        baseUrl: 'http://127.0.0.1:11434',
      },
    };

    const resolved = resolveModelsWithEnv(entries, {
      GEMINI_API_KEY: 'g-key',
      ANTHROPIC_API_KEY: 'a-key',
      OPENAI_API_KEY: 'o-key',
    });

    // rng=0 swaps index 1 with index 0 -> claude-haiku first, gemini-fast second, then lower priorities
    const orderA = buildFailoverOrder(resolved, { rng: () => 0 }).map((m) => m.id);
    expect(orderA).toEqual(['claude-haiku', 'gemini-fast', 'openai-mini', 'local-ollama']);

    // rng=0.99 keeps index 1 at index 1 -> gemini-fast first, claude-haiku second
    const orderB = buildFailoverOrder(resolved, { rng: () => 0.99 }).map((m) => m.id);
    expect(orderB).toEqual(['gemini-fast', 'claude-haiku', 'openai-mini', 'local-ollama']);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('skips disabled models, models missing credentials, and models in error cooldown', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-08T12:00:00Z'));

    const resolved = resolveModelsWithEnv(
      {
        primary: {
          provider: 'gemini',
          model: 'gemini-2.5-flash-lite',
          effort: 'low',
          priority: 100,
          enabled: true,
        },
        disabledModel: {
          provider: 'anthropic',
          model: 'claude-haiku-5-5',
          effort: 'low',
          priority: 100,
          enabled: false,
        },
        missingKey: {
          provider: 'openai',
          model: 'gpt-4.1-mini',
          effort: 'low',
          priority: 90,
          enabled: true,
        },
        fallback: {
          provider: 'openrouter',
          model: 'google/gemini-2.5-flash',
          effort: 'medium',
          priority: 50,
          enabled: true,
        },
      },
      {
        GEMINI_API_KEY: 'g-key',
        ANTHROPIC_API_KEY: 'a-key',
        OPENROUTER_API_KEY: 'or-key',
      },
    );

    const cooldowns = new CooldownTracker();
    cooldowns.coolDown('primary', 60_000);

    // While primary is rate-limited (in cooldown), only fallback is eligible
    vi.advanceTimersByTime(10_000);
    const duringCooldown = buildFailoverOrder(resolved, {
      cooldowns,
      rng: () => 0.5,
    }).map((m) => m.id);
    expect(duringCooldown).toEqual(['fallback']);

    // Once cooldown expires, primary returns to the top of the failover chain
    vi.advanceTimersByTime(50_000);
    const afterCooldown = buildFailoverOrder(resolved, {
      cooldowns,
      rng: () => 0.5,
    }).map((m) => m.id);
    expect(afterCooldown).toEqual(['primary', 'fallback']);
  });
});
