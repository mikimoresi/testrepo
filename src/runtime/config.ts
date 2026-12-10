import { z } from 'zod';
import { boolEnvSchema, normalizeEnv } from './env-utils.js';
import {
  buildDefaultModelsFromEnv,
  resolveModelsWithEnv,
  type ModelEntryConfig,
  type ResolvedModelConfig,
} from './models.js';

/**
 * Pure Kernel configuration (100% domain-agnostic & LLM-provider-agnostic).
 * Covers process/boot flags and secrets only: display driver, simulator,
 * messaging channel, multi-model routing/failover, memory limits, and settings path.
 * User infrastructure & job data live in the unified `config/aikira.json` file.
 */

const allowedUserIdsSchema = z
  .string()
  .optional()
  .transform((raw, ctx) => {
    if (!raw) return [] as number[];
    const ids: number[] = [];
    for (const part of raw.split(',')) {
      const token = part.trim();
      if (!token) continue;
      if (!/^\d+$/.test(token)) {
        ctx.addIssue({
          code: 'custom',
          message: `TELEGRAM_ALLOWED_USER_IDS contains non-numeric ID: "${token}"`,
        });
        return z.NEVER;
      }
      ids.push(Number(token));
    }
    return ids;
  });

const kernelEnvSchema = z
  .object({
    DISPLAY_DRIVER: z.enum(['none', 'web', 'ssd1327']).default('none'),
    ALLOW_REAL_HARDWARE: boolEnvSchema,
    AIKIRA_CONFIG_PATH: z.string().min(1).default('config/aikira.json'),

    SIM_HOST: z.string().default('0.0.0.0'),
    SIM_PORT: z.coerce.number().int().min(1).max(65535).default(8080),

    BAKED_ASSETS_DIR: z.string().default('assets/baked'),
    AWAKE_IDLE_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(300_000),
    SLEEP_HOURLY_ANIM_MS: z.coerce.number().int().min(500).default(5_000),

    TELEGRAM_BOT_TOKEN: z.string().optional(),
    TELEGRAM_ALLOWED_USER_IDS: allowedUserIdsSchema,
    TELEGRAM_MAX_MESSAGE_AGE_SEC: z.coerce.number().int().min(5).default(60),
    CONFIRMATION_TTL_MS: z.coerce.number().int().min(5_000).default(30_000),

    MODELS_CONFIG_PATH: z.string().default('config/models.json'),
    MODEL_FAILOVER_COOLDOWN_MS: z.coerce.number().int().min(1_000).default(60_000),
    AGENT_MEMORY_MAX_TURNS: z.coerce.number().int().min(1).max(50).default(10),
    AGENT_MEMORY_TTL_MS: z.coerce.number().int().min(10_000).default(1_200_000),
    TOOL_OUTPUT_MAX_CHARS: z.coerce.number().int().min(200).max(32_000).default(4_000),
    TOOL_DEFAULT_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(180_000),
  })
  .superRefine((val, ctx) => {
    // Fail-closed security invariant: never accept Telegram updates without an explicit allowlist.
    if (val.TELEGRAM_BOT_TOKEN && val.TELEGRAM_ALLOWED_USER_IDS.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['TELEGRAM_ALLOWED_USER_IDS'],
        message:
          'TELEGRAM_ALLOWED_USER_IDS must contain at least one numeric user ID when TELEGRAM_BOT_TOKEN is set',
      });
    }
  });

export interface KernelConfig {
  displayDriver: 'none' | 'web' | 'ssd1327';
  /** Safety guard: must be true to activate techniques flagged `sideEffects: 'real'`. */
  allowRealHardware: boolean;
  /** Path to unified declarative settings JSON (`config/aikira.json`). */
  settingsPath: string;
  sim: { host: string; port: number };
  display: { bakedAssetsDir: string; awakeIdleTimeoutMs: number; sleepHourlyAnimMs: number };
  telegram: {
    botToken?: string;
    allowedUserIds: number[];
    maxMessageAgeSec: number;
    confirmationTtlMs: number;
  };
  agent: {
    modelsConfigPath: string;
    failoverCooldownMs: number;
    /** Object-of-objects keyed by model alias (e.g. "gemini-fast", "claude-haiku"). */
    models: Record<string, ResolvedModelConfig>;
    memoryMaxTurns: number;
    memoryTtlMs: number;
    toolOutputMaxChars: number;
    toolDefaultTimeoutMs: number;
  };
}

export function parseKernelConfig(
  env: Record<string, string | undefined> = process.env,
  modelEntries?: Record<string, ModelEntryConfig>,
): KernelConfig {
  const normalized = normalizeEnv(env);
  const parsed = kernelEnvSchema.parse(normalized);
  const rawModels = modelEntries ?? buildDefaultModelsFromEnv(normalized);

  return {
    displayDriver: parsed.DISPLAY_DRIVER,
    allowRealHardware: parsed.ALLOW_REAL_HARDWARE,
    settingsPath: parsed.AIKIRA_CONFIG_PATH,
    sim: { host: parsed.SIM_HOST, port: parsed.SIM_PORT },
    display: {
      bakedAssetsDir: parsed.BAKED_ASSETS_DIR,
      awakeIdleTimeoutMs: parsed.AWAKE_IDLE_TIMEOUT_MS,
      sleepHourlyAnimMs: parsed.SLEEP_HOURLY_ANIM_MS,
    },
    telegram: {
      botToken: parsed.TELEGRAM_BOT_TOKEN,
      allowedUserIds: parsed.TELEGRAM_ALLOWED_USER_IDS,
      maxMessageAgeSec: parsed.TELEGRAM_MAX_MESSAGE_AGE_SEC,
      confirmationTtlMs: parsed.CONFIRMATION_TTL_MS,
    },
    agent: {
      modelsConfigPath: parsed.MODELS_CONFIG_PATH,
      failoverCooldownMs: parsed.MODEL_FAILOVER_COOLDOWN_MS,
      models: resolveModelsWithEnv(rawModels, normalized),
      memoryMaxTurns: parsed.AGENT_MEMORY_MAX_TURNS,
      memoryTtlMs: parsed.AGENT_MEMORY_TTL_MS,
      toolOutputMaxChars: parsed.TOOL_OUTPUT_MAX_CHARS,
      toolDefaultTimeoutMs: parsed.TOOL_DEFAULT_TIMEOUT_MS,
    },
  };
}
