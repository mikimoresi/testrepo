import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { orderCandidates, type CooldownTracker } from './failover.js';

/**
 * Provider-agnostic Multi-Model configuration & Failover Router.
 *
 * Design principles:
 * - Secrets (API keys) NEVER live in JSON files; each model references the
 *   env variable name (`apiKeyEnv`) where its key is stored.
 * - Higher `priority` number = tried first (e.g. 100 before 80 before 50).
 * - Models sharing the same `priority` are shuffled randomly (Fisher-Yates)
 *   so load is distributed while preserving every sibling as an immediate
 *   failover candidate if the first choice hits rate-limiting (429) or errors.
 */

export const llmProviderSchema = z.enum([
  'gemini',
  'anthropic',
  'openai',
  'openrouter',
  'ollama',
]);

export const reasoningEffortSchema = z.enum(['none', 'low', 'medium', 'high', 'xhigh']);

const defaultApiKeyEnvByProvider: Record<LlmProviderKind, string | undefined> = {
  gemini: 'GEMINI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  ollama: undefined,
};

const modelEntrySchema = z.object({
  provider: llmProviderSchema,
  model: z.string().min(1),
  effort: reasoningEffortSchema.default('low'),
  priority: z.number().int().min(0).max(1_000).default(50),
  enabled: z.boolean().default(true),
  apiKeyEnv: z.string().min(1).optional(),
  baseUrl: z.string().url().optional(),
});

const modelsFileSchema = z.object({
  models: z.record(z.string().min(1), modelEntrySchema),
});

export type LlmProviderKind = z.infer<typeof llmProviderSchema>;
export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>;
export type ModelEntryConfig = z.infer<typeof modelEntrySchema>;
export type ModelsFileConfig = z.infer<typeof modelsFileSchema>;

export interface ResolvedModelConfig extends ModelEntryConfig {
  id: string;
  apiKey?: string;
}

export function parseModelsFile(raw: unknown): ModelsFileConfig {
  return modelsFileSchema.parse(raw);
}

/**
 * Zero-config fallback: if no models.json exists yet, automatically build a
 * sensible model map from whichever provider API keys exist in `env`.
 */
export function buildDefaultModelsFromEnv(
  env: Record<string, string | undefined>,
): Record<string, ModelEntryConfig> {
  const models: Record<string, ModelEntryConfig> = {};

  if (env.GEMINI_API_KEY?.trim()) {
    models['gemini-default'] = {
      provider: 'gemini',
      model: 'gemini-2.5-flash-lite',
      effort: 'low',
      priority: 100,
      enabled: true,
      apiKeyEnv: 'GEMINI_API_KEY',
    };
  }
  if (env.ANTHROPIC_API_KEY?.trim()) {
    models['anthropic-default'] = {
      provider: 'anthropic',
      model: 'claude-haiku-5-5',
      effort: 'low',
      priority: 100,
      enabled: true,
      apiKeyEnv: 'ANTHROPIC_API_KEY',
    };
  }
  if (env.OPENAI_API_KEY?.trim()) {
    models['openai-default'] = {
      provider: 'openai',
      model: 'gpt-4.1-mini',
      effort: 'low',
      priority: 80,
      enabled: true,
      apiKeyEnv: 'OPENAI_API_KEY',
    };
  }
  if (env.OPENROUTER_API_KEY?.trim()) {
    models['openrouter-default'] = {
      provider: 'openrouter',
      model: 'google/gemini-2.5-flash',
      effort: 'low',
      priority: 50,
      enabled: true,
      apiKeyEnv: 'OPENROUTER_API_KEY',
    };
  }
  if (env.OLLAMA_BASE_URL?.trim()) {
    models['ollama-default'] = {
      provider: 'ollama',
      model: 'qwen2.5:3b',
      effort: 'none',
      priority: 10,
      enabled: true,
      baseUrl: env.OLLAMA_BASE_URL.trim(),
    };
  }

  return models;
}

/**
 * Attach resolved runtime credentials from `env` onto parsed model entries.
 */
export function resolveModelsWithEnv(
  entries: Record<string, ModelEntryConfig>,
  env: Record<string, string | undefined>,
): Record<string, ResolvedModelConfig> {
  const resolved: Record<string, ResolvedModelConfig> = {};
  for (const [id, entry] of Object.entries(entries)) {
    const keyEnvName = entry.apiKeyEnv ?? defaultApiKeyEnvByProvider[entry.provider];
    const rawKey = keyEnvName ? env[keyEnvName]?.trim() : undefined;
    const baseUrl =
      entry.baseUrl ?? (entry.provider === 'ollama' ? env.OLLAMA_BASE_URL?.trim() : undefined);

    resolved[id] = {
      ...entry,
      id,
      apiKey: rawKey || undefined,
      baseUrl: baseUrl || undefined,
    };
  }
  return resolved;
}

export function loadModelsConfigFile(
  configPath: string,
  env: Record<string, string | undefined> = process.env,
): Record<string, ResolvedModelConfig> {
  const resolved = path.resolve(configPath);
  if (existsSync(resolved)) {
    const raw = JSON.parse(readFileSync(resolved, 'utf8')) as unknown;
    return resolveModelsWithEnv(parseModelsFile(raw).models, env);
  }
  return resolveModelsWithEnv(buildDefaultModelsFromEnv(env), env);
}

export interface FailoverOrderOptions {
  /** Shared cooldown tracker marking recently failed/rate-limited models. */
  cooldowns?: CooldownTracker;
  /** Injectable PRNG (0..1) for deterministic testing. */
  rng?: () => number;
}

function isModelUsable(model: ResolvedModelConfig): boolean {
  if (!model.enabled) return false;
  if (model.provider === 'ollama') return Boolean(model.baseUrl);
  return Boolean(model.apiKey);
}

/**
 * Build the exact ordered failover chain for an LLM request by reusing the
 * generic `orderCandidates()` engine from `failover.ts`.
 */
export function buildFailoverOrder(
  models: Record<string, ResolvedModelConfig>,
  options: FailoverOrderOptions = {},
): ResolvedModelConfig[] {
  const usable = Object.values(models).filter(isModelUsable);
  return orderCandidates(usable, options);
}
