import { z } from 'zod';
import type { AnyAction, AnyTechnique } from './workflow.js';
import { KERNEL_OUTCOMES } from './workflow.js';

/**
 * Pure fail-fast validation & binding between registered Capabilities/Techniques
 * and the user's declarative `userSettings` overlay.
 *
 * Keeps data strictly separated from control flow:
 * - `techniques`: which adapters/transports exist in the user's setup + base params
 * - `capabilities`: explicit execution order + per-capability param overrides
 * - `messages`: outcome-indexed notification templates per action
 */

const paramsSchema = z.record(z.string(), z.unknown());

// Strict object so removed/misspelled keys (like legacy `cooldownMs`) fail fast at boot.
const capabilitySettingSchema = z.strictObject({
  order: z.array(z.string().min(1)).min(1),
  override: z.record(z.string(), paramsSchema).default({}),
});

export const workflowSettingsSchema = z.object({
  techniques: z.record(z.string(), paramsSchema).default({}),
  capabilities: z.record(z.string(), capabilitySettingSchema).default({}),
  messages: z.record(z.string(), z.record(z.string(), z.string())).default({}),
});

export type WorkflowSettings = z.infer<typeof workflowSettingsSchema>;

export interface Binding {
  techniqueId: string;
  technique: AnyTechnique;
  /** Already parsed and defaulted via `technique.configSchema`. */
  config: unknown;
}

export interface ResolveBindingsOptions {
  /** Must be true to bind techniques flagged `sideEffects: 'real'` (maps to ALLOW_REAL_HARDWARE). */
  allowRealSideEffects?: boolean;
}

/**
 * Resolves registered techniques against `userSettings` at startup (fail-fast).
 *
 * Rules:
 * 1. Duplicate `<capability>/<techniqueId>` registrations throw immediately.
 * 2. A technique is active ONLY if its `id` is present in `settings.techniques`.
 * 3. If `settings.capabilities[cap]` exists, `order` selects the exact list & order.
 * 4. Otherwise, all active techniques for that capability run in registration order.
 * 5. Techniques marked `sideEffects: 'real'` fail fast unless `allowRealSideEffects` is true.
 * 6. Params merge `{ ...techniques[id], ...override[id] }` and are validated by Zod.
 */
export function resolveBindings(
  techniques: readonly AnyTechnique[],
  settings: WorkflowSettings,
  options: ResolveBindingsOptions = {},
): Map<string, Binding[]> {
  const allowReal = options.allowRealSideEffects ?? false;
  const byCapability = new Map<string, Map<string, AnyTechnique>>();
  const registeredTechIds = new Set<string>();

  for (const tech of techniques) {
    registeredTechIds.add(tech.id);
    let bucket = byCapability.get(tech.capability);
    if (!bucket) {
      bucket = new Map();
      byCapability.set(tech.capability, bucket);
    }
    if (bucket.has(tech.id)) {
      throw new Error(`Duplicate technique "${tech.id}" registered for capability "${tech.capability}"`);
    }
    bucket.set(tech.id, tech);
  }

  // Catch typos where settings configure a technique ID that no registered technique provides
  for (const techId of Object.keys(settings.techniques)) {
    if (!registeredTechIds.has(techId)) {
      throw new Error(
        `techniques["${techId}"]: unknown technique ID (registered: ${[...registeredTechIds].join(', ') || 'none'})`,
      );
    }
  }

  // Catch typos where settings reference a capability that no technique provides
  for (const cap of Object.keys(settings.capabilities)) {
    if (!byCapability.has(cap)) {
      throw new Error(
        `capabilities["${cap}"]: no techniques registered for this capability`,
      );
    }
  }

  const resolved = new Map<string, Binding[]>();

  for (const [capability, registeredMap] of byCapability) {
    const capCfg = settings.capabilities[capability];
    const availableIds = [...registeredMap.keys()];
    const activeIds = availableIds.filter((id) => id in settings.techniques);

    const orderedIds = capCfg ? capCfg.order : activeIds;
    const bindings: Binding[] = [];

    for (const techId of orderedIds) {
      const technique = registeredMap.get(techId);
      if (!technique) {
        throw new Error(
          `capabilities["${capability}"].order: "${techId}" is not registered (available: ${availableIds.join(', ')})`,
        );
      }
      if (!(techId in settings.techniques)) {
        throw new Error(
          `capabilities["${capability}"].order: "${techId}" is not enabled in userSettings.techniques`,
        );
      }
      if (technique.sideEffects === 'real' && !allowReal) {
        throw new Error(
          `Technique "${capability}/${techId}" has real side effects; set ALLOW_REAL_HARDWARE=true to enable it`,
        );
      }

      const mergedParams = {
        ...settings.techniques[techId],
        ...(capCfg?.override[techId] ?? {}),
      };

      const parsed = technique.configSchema.safeParse(mergedParams);
      if (!parsed.success) {
        throw new Error(
          `Invalid config for technique "${capability}/${techId}":\n${z.prettifyError(parsed.error)}`,
        );
      }

      bindings.push({
        techniqueId: techId,
        technique,
        config: parsed.data,
      });
    }

    resolved.set(capability, bindings);
  }

  return resolved;
}

/**
 * Ensures every configured `settings.messages[actionId][outcome]` points to
 * a real registered action and a declared (or kernel) outcome.
 */
export function validateMessages(
  actions: readonly AnyAction[],
  settings: WorkflowSettings,
): void {
  const byId = new Map<string, AnyAction>();
  for (const action of actions) {
    byId.set(action.id, action);
  }

  const kernelSet = new Set<string>(KERNEL_OUTCOMES);

  for (const [actionId, outcomeMap] of Object.entries(settings.messages)) {
    const action = byId.get(actionId);
    if (!action) {
      throw new Error(`messages["${actionId}"]: unknown action ID`);
    }
    const allowed = new Set<string>([...action.outcomes, ...kernelSet]);
    for (const outcome of Object.keys(outcomeMap)) {
      if (!allowed.has(outcome)) {
        throw new Error(
          `messages["${actionId}"]["${outcome}"]: undeclared outcome (allowed: ${[...allowed].join(', ')})`,
        );
      }
    }
  }
}
