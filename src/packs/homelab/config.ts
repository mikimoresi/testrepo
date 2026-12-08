import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { boolEnvSchema, normalizeEnv } from '../../runtime/env-utils.js';

/**
 * Configuration for the optional "Homelab Awakener" Tool Pack:
 * - Physical GPIO power-on (`PWR_SW` / `PWR_LED`) + graceful SSH shutdown
 * - Remote coding-agent delegation (`agy` / `claude` over ACP)
 * - Declarative projects & workflows loaded from `config/projects.json`
 *
 * Developers who want a different companion (e.g. Home Assistant, Docker, etc.)
 * can simply disable this pack via `ENABLED_PACKS` without touching `src/runtime/`.
 */

const homelabEnvSchema = z
  .object({
    POWER_DRIVER: z.enum(['mock', 'gpio']).default('mock'),
    SSH_MODE: z.enum(['mock', 'real']).default('mock'),
    ALLOW_REAL_HARDWARE: boolEnvSchema,

    SERVER_NAME: z.string().default('homelab'),
    SERVER_HOST: z.string().default('127.0.0.1'),
    SERVER_SSH_PORT: z.coerce.number().int().min(1).max(65535).default(22),
    SERVER_SSH_USER: z.string().default('agent'),
    SERVER_SSH_KEY_PATH: z.string().default('~/.ssh/id_ed25519_aikira'),
    SERVER_BOOT_TIMEOUT_MS: z.coerce.number().int().min(1_000).default(120_000),
    POWER_PULSE_MS: z.coerce.number().int().min(50).max(2_000).default(400),
    POWER_COOLDOWN_MS: z.coerce.number().int().min(1_000).default(10_000),

    PROJECTS_CONFIG_PATH: z.string().default('config/projects.json'),
  })
  .superRefine((val, ctx) => {
    // Hard safety guard: real GPIO or real SSH requires explicit opt-in so
    // dev/CI runs cannot accidentally reboot or touch the host machine.
    if ((val.POWER_DRIVER === 'gpio' || val.SSH_MODE === 'real') && !val.ALLOW_REAL_HARDWARE) {
      ctx.addIssue({
        code: 'custom',
        path: ['ALLOW_REAL_HARDWARE'],
        message:
          'ALLOW_REAL_HARDWARE=true is required when POWER_DRIVER=gpio or SSH_MODE=real',
      });
    }
  });

export interface HomelabConfig {
  powerDriver: 'mock' | 'gpio';
  sshMode: 'mock' | 'real';
  allowRealHardware: boolean;
  server: {
    name: string;
    host: string;
    sshPort: number;
    sshUser: string;
    sshKeyPath: string;
    bootTimeoutMs: number;
    powerPulseMs: number;
    powerCooldownMs: number;
  };
  projectsConfigPath: string;
}

export function parseHomelabConfig(
  env: Record<string, string | undefined> = process.env,
): HomelabConfig {
  const parsed = homelabEnvSchema.parse(normalizeEnv(env));
  return {
    powerDriver: parsed.POWER_DRIVER,
    sshMode: parsed.SSH_MODE,
    allowRealHardware: parsed.ALLOW_REAL_HARDWARE,
    server: {
      name: parsed.SERVER_NAME,
      host: parsed.SERVER_HOST,
      sshPort: parsed.SERVER_SSH_PORT,
      sshUser: parsed.SERVER_SSH_USER,
      sshKeyPath: parsed.SERVER_SSH_KEY_PATH,
      bootTimeoutMs: parsed.SERVER_BOOT_TIMEOUT_MS,
      powerPulseMs: parsed.POWER_PULSE_MS,
      powerCooldownMs: parsed.POWER_COOLDOWN_MS,
    },
    projectsConfigPath: parsed.PROJECTS_CONFIG_PATH,
  };
}

// ---------------------------------------------------------------------------
// Declarative Projects & Workflows Schema (config/projects.json)
// ---------------------------------------------------------------------------

const baseWorkflowSchema = z.object({
  description: z.string().min(1),
  label: z.string().min(1).max(32),
  timeoutMs: z.number().int().min(1_000).default(180_000),
});

const acpAgentSchema = z.enum(['agy', 'claude']);
const acpEffortSchema = z.enum(['low', 'medium', 'high', 'xhigh']);
const acpPermissionModeSchema = z.enum(['default', 'accept-edits', 'plan']);

const workflowSchema = z.discriminatedUnion('mode', [
  baseWorkflowSchema.extend({
    mode: z.literal('acp'),
    agent: acpAgentSchema.default('agy'),
    model: z.string().min(1).optional(),
    effort: acpEffortSchema.optional(),
    permissionMode: acpPermissionModeSchema.default('accept-edits'),
    prompt: z.string().min(1),
    wakeServer: z.boolean().default(true),
    autoShutdownOnFinish: z.boolean().default(false),
  }),
  baseWorkflowSchema.extend({
    mode: z.literal('script'),
    command: z.string().min(1),
    wakeServer: z.boolean().default(false),
    autoShutdownOnFinish: z.boolean().default(false),
  }),
  baseWorkflowSchema.extend({
    mode: z.literal('power'),
    action: z.enum(['on', 'off']),
    pulseMs: z.number().int().min(50).max(2_000).default(400),
    waitForSsh: z.boolean().default(true),
    requiresConfirmation: z.boolean().default(false),
    checkIdleFirst: z.boolean().default(true),
  }),
]);

const projectSchema = z.object({
  name: z.string().min(1),
  description: z.string().min(1),
  cwd: z.string().min(1),
  addDirs: z.array(z.string().min(1)).default([]),
  workflows: z.record(z.string(), workflowSchema).default({}),
});

const projectsFileSchema = z.object({
  projects: z.record(z.string(), projectSchema),
});

export type WorkflowConfig = z.infer<typeof workflowSchema>;
export type ProjectConfig = z.infer<typeof projectSchema>;
export type ProjectsConfig = z.infer<typeof projectsFileSchema>;

export function parseProjectsConfig(raw: unknown): ProjectsConfig {
  return projectsFileSchema.parse(raw);
}

export function loadProjectsConfigFile(configPath: string): ProjectsConfig {
  const resolved = path.resolve(configPath);
  const fallback = path.resolve('config/projects.example.json');
  const target = existsSync(resolved) ? resolved : fallback;
  if (!existsSync(target)) {
    return { projects: {} };
  }
  const raw = JSON.parse(readFileSync(target, 'utf8')) as unknown;
  return parseProjectsConfig(raw);
}
