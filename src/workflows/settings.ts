import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { reasoningEffortSchema } from '../runtime/models.js';
import { workflowSettingsSchema } from '../runtime/workflow-settings.js';

/**
 * Unified declarative settings schema for `config/aikira.json` (gitignored).
 *
 * Design rules (ADR-003, ADR-004, ADR-005):
 * - Secrets and boot/process flags live in env (`.env` / systemd `EnvironmentFile=`).
 * - ALL user infrastructure, technique wiring, notification templates, and project jobs
 *   live in one strict JSON file so typos fail fast at startup.
 * - Control flow (wake, verify, shutdown) lives exclusively in TypeScript workflow code.
 */

const machineSchema = z.strictObject({
  name: z.string().min(1).default('homelab'),
  host: z.string().min(1),
  sshPort: z.number().int().min(1).max(65535).default(22),
  bootTimeoutMs: z.number().int().min(10_000).default(180_000),
  shutdownMarginMs: z.number().int().min(10_000).max(120_000).default(25_000),
});

/**
 * Independent objective verifiers (ADR-005).
 * Every project job MUST declare at least one verifier; agent exit code alone never suffices.
 */
const checkSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('http'),
    url: z.url({ protocol: /^https?$/ }),
    expectStatus: z.number().int().min(100).max(599).default(200),
  }),
  z.strictObject({
    kind: z.literal('tcp'),
    host: z.string().min(1),
    port: z.number().int().min(1).max(65535),
  }),
  z.strictObject({
    kind: z.literal('remote_command'),
    argv: z.array(z.string().min(1)).min(1),
    expectExit: z.number().int().default(0),
  }),
]);

/**
 * Job execution strategy.
 * - `script`: deterministic argv array (never a shell command string).
 * - `agent`: remote coding agent prompt (reuses `reasoningEffortSchema` from `models.ts`).
 * (`runbook` kind will be added in Step 21.)
 */
const runSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('script'),
    argv: z.array(z.string().min(1)).min(1),
  }),
  z.strictObject({
    kind: z.literal('agent'),
    agent: z.enum(['claude', 'agy']).default('agy'),
    model: z.string().min(1).optional(),
    effort: reasoningEffortSchema.optional(),
    prompt: z.string().min(1),
  }),
]);

const jobSchema = z.strictObject({
  description: z.string().min(1),
  label: z.string().min(1).max(32),
  timeoutMs: z.number().int().min(1_000).default(900_000),
  run: runSchema,
  /** P0 invariant: no job without at least one independent verifier (fails fast at boot). */
  verify: z.array(checkSchema).min(1),
  /** `restore` shuts down iff Aikira woke the server and all verifiers pass; failures always leave ON. */
  afterSuccess: z.enum(['restore', 'leave_on']).default('restore'),
});

const projectSchema = z.strictObject({
  name: z.string().min(1),
  description: z.string().min(1),
  cwd: z.string().startsWith('/'),
  addDirs: z.array(z.string().startsWith('/')).default([]),
  jobs: z.record(z.string().min(1), jobSchema).default({}),
});

export const aikiraFileSchema = z.strictObject({
  ...workflowSettingsSchema.shape,
  machine: machineSchema,
  projects: z.record(z.string().min(1), projectSchema).default({}),
});

export type MachineSettings = z.infer<typeof machineSchema>;
export type VerificationCheck = z.infer<typeof checkSchema>;
export type JobRunSpec = z.infer<typeof runSchema>;
export type JobSettings = z.infer<typeof jobSchema>;
export type ProjectSettings = z.infer<typeof projectSchema>;
export type AikiraSettings = z.infer<typeof aikiraFileSchema>;

export function parseAikiraSettings(raw: unknown): AikiraSettings {
  return aikiraFileSchema.parse(raw);
}

export function loadAikiraSettingsFile(configPath: string): AikiraSettings {
  const resolved = path.resolve(configPath);
  if (!existsSync(resolved)) {
    throw new Error(
      `Aikira settings file not found at "${resolved}". Copy config/aikira.example.json to config/aikira.json and configure it first.`,
    );
  }
  const raw = JSON.parse(readFileSync(resolved, 'utf8')) as unknown;
  return parseAikiraSettings(raw);
}
