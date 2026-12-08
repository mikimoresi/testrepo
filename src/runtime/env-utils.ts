import { z } from 'zod';

/**
 * Shared env-parsing helpers used by both the Kernel and Tool Packs.
 * Empty strings (e.g. `SIM_PORT=`) are treated as unset so Zod defaults apply.
 */
export function normalizeEnv(
  env: Record<string, string | undefined>,
): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) {
    const trimmed = v?.trim();
    out[k] = trimmed === '' ? undefined : trimmed;
  }
  return out;
}

export const boolEnvSchema = z
  .enum(['true', 'false', '1', '0'])
  .default('false')
  .transform((v) => v === 'true' || v === '1');
