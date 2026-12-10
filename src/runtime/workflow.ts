import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { TypedEventBus } from './bus.js';
import type { EdgeEvents } from './events.js';
import {
  resolveBindings,
  validateMessages,
  workflowSettingsSchema,
  type Binding,
  type WorkflowSettings,
} from './workflow-settings.js';

/**
 * Micro-Kernel for composable, closed-loop Workflows and Capability Techniques.
 *
 * Core rule:
 * - Data (`userSettings`) declares WHAT adapters are available, in WHICH order,
 *   and WHAT messages to send per outcome.
 * - Code (`defineAction`) expresses WHEN and IF (normal `if/else`, `await`, `return`)
 *   using 5 tiny primitives: `run`, `perform`, `expect`, `withLock`, `confirm`/`notify`.
 */

export interface ActionResult {
  /** Did the step/technique succeed? Drives automatic failover in `perform()`. */
  ok: boolean;
  /** Domain outcome (e.g. 'on', 'off', 'idle', 'released') or kernel outcome. */
  outcome: string;
  /** Human-readable explanation, available as `{detail}` in notification templates. */
  detail?: string;
  /** Optional structured payload, keys available as `{key}` in notification templates. */
  data?: Record<string, unknown>;
}

/** Outcomes any action can emit without listing them explicitly in `outcomes`. */
export const KERNEL_OUTCOMES = ['error', 'timeout', 'cancelled', 'locked'] as const;

export function success(outcome: string, data?: Record<string, unknown>): ActionResult {
  return data ? { ok: true, outcome, data } : { ok: true, outcome };
}

export function failure(outcome: string, detail: string): ActionResult {
  return { ok: false, outcome, detail };
}

// ---------------------------------------------------------------------------
// Immutable Run Origin Metadata & Confirmation Request
// ---------------------------------------------------------------------------

export interface RunMeta {
  /** Origin channel identifier (e.g. 'telegram' | 'cli' | 'scheduler' | 'test'). */
  readonly channel: string;
  /** Authenticated principal identifier (e.g. numeric Telegram user ID as string). */
  readonly principalId: string;
  /** Optional conversation/chat identifier used to bind confirmations and replies. */
  readonly conversationId?: string;
  /** Optional channel message ID for idempotency and audit correlation. */
  readonly messageId?: string;
  /** Original channel message text verbatim — NEVER synthesized or rewritten by an LLM. */
  readonly rawMessage?: string;
  /** Epoch milliseconds when the triggering request was received. */
  readonly receivedAtMs: number;
}

export type ConfirmRisk = 'normal' | 'high';

export interface ConfirmOptions {
  /** 'normal' = standard confirmation (e.g. tap button); 'high' = step-up check (e.g. TOTP/PIN) */
  risk?: ConfirmRisk;
}

export interface ConfirmRequest {
  question: string;
  actionId: string;
  risk: ConfirmRisk;
  meta: RunMeta;
}

// ---------------------------------------------------------------------------
// Technique & Action definitions (identity helpers for clean TS inference)
// ---------------------------------------------------------------------------

export interface TechniqueContext {
  readonly signal: AbortSignal;
  journal(message: string): void;
  confirm(question: string, options?: ConfirmOptions): Promise<boolean>;
}

export interface Technique<TConfig = unknown, TInput = unknown> {
  id: string;
  capability: string;
  description: string;
  /** Mark `'real'` on adapters with external hardware/network side effects (guarded by ALLOW_REAL_HARDWARE). */
  sideEffects?: 'real';
  configSchema: z.ZodType<TConfig>;
  execute(ctx: TechniqueContext, input: TInput, config: TConfig): Promise<ActionResult>;
}

// Boundary alias so heterogeneously typed techniques can live in one array cleanly.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTechnique = Technique<any, any>;

export interface Action<TInput = void> {
  id: string;
  description: string;
  label?: string;
  /** Internal helper actions can be called via `run()`/`ctx.run()`, but are hidden from LLM `toolSchemas()` and `listActions()`. */
  internal?: boolean;
  /** Capabilities that must have at least one active binding at startup (fail-fast). */
  requires?: readonly string[];
  outcomes: readonly string[];
  inputSchema?: z.ZodType<TInput>;
  timeoutMs?: number;
  run(ctx: WorkflowContext, input: TInput): Promise<ActionResult>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyAction = Action<any>;

/** Identity helper: lets TypeScript infer `config` directly from `configSchema`. */
export function defineTechnique<TConfig, TInput = unknown>(
  technique: Technique<TConfig, TInput>,
): Technique<TConfig, TInput> {
  return technique;
}

/** Identity helper: lets TypeScript infer `input` directly from `inputSchema`. */
export function defineAction<TInput = void>(action: Action<TInput>): Action<TInput> {
  return action;
}

// ---------------------------------------------------------------------------
// Workflow Context & Runtime
// ---------------------------------------------------------------------------

export interface ExpectOptions<TInput = void> {
  everyMs: number;
  timeoutMs: number;
  input?: TInput;
}

export interface ToolSchema {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface WorkflowContext {
  readonly actionId: string;
  readonly signal: AbortSignal;
  /** Frozen origin metadata propagated unchanged through child `run()` and `expect()` calls. */
  readonly meta: RunMeta;
  run(action: Action<void>): Promise<ActionResult>;
  run<TInput>(action: Action<TInput>, input: TInput): Promise<ActionResult>;
  perform(capability: string, input?: unknown): Promise<ActionResult>;
  expect<TInput = void>(
    action: Action<TInput>,
    expectedOutcome: string,
    options: ExpectOptions<TInput>,
  ): Promise<ActionResult>;
  withLock(key: string, fn: () => Promise<ActionResult>): Promise<ActionResult>;
  confirm(question: string, options?: ConfirmOptions): Promise<boolean>;
  notify(what: string | ActionResult): Promise<ActionResult>;
  setLabel(label: string): void;
  journal(message: string): void;
}

export interface JournalEntry {
  atMs: number;
  actionId: string;
  message: string;
}

export interface RunReport {
  result: ActionResult;
  journal: JournalEntry[];
}

export interface WorkflowRuntimeOptions {
  techniques: readonly AnyTechnique[];
  actions: readonly AnyAction[];
  settings: unknown;
  bus: TypedEventBus<EdgeEvents>;
  /** Must be true to allow techniques flagged `sideEffects: 'real'`. Defaults to false. */
  allowRealSideEffects?: boolean;
  confirm?: (request: ConfirmRequest) => Promise<boolean>;
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function interpolateTemplate(
  template: string,
  vars: Record<string, unknown>,
): string {
  return template.replace(/\{(\w+)\}/g, (_match, key: string) => {
    const val = vars[key];
    return val === undefined || val === null ? '' : String(val);
  });
}

export class WorkflowRuntime {
  private readonly bindings: Map<string, Binding[]>;
  private readonly actionsById = new Map<string, AnyAction>();
  private readonly settings: WorkflowSettings;
  private readonly bus: TypedEventBus<EdgeEvents>;
  private readonly confirmPort: (request: ConfirmRequest) => Promise<boolean>;
  private readonly locks = new Map<string, { rootRunId: string; actionId: string }>();

  constructor(options: WorkflowRuntimeOptions) {
    this.settings = workflowSettingsSchema.parse(options.settings);
    this.bindings = resolveBindings(options.techniques, this.settings, {
      allowRealSideEffects: options.allowRealSideEffects ?? false,
    });
    validateMessages(options.actions, this.settings);
    this.bus = options.bus;
    // Safe default: without an explicit HITL confirmation port, confirmations deny.
    this.confirmPort = options.confirm ?? (async () => false);

    for (const action of options.actions) {
      if (this.actionsById.has(action.id)) {
        throw new Error(`Duplicate action ID "${action.id}"`);
      }
      this.assertRequiredCapabilities(action);
      this.actionsById.set(action.id, action);
    }
  }

  private assertRequiredCapabilities(action: AnyAction): void {
    for (const capability of action.requires ?? []) {
      const bound = this.bindings.get(capability);
      if (!bound || bound.length === 0) {
        throw new Error(
          `Action "${action.id}" requires capability "${capability}", which has no active technique bound`,
        );
      }
    }
  }

  listActions(): Array<{ id: string; label?: string; description: string }> {
    return [...this.actionsById.values()]
      .filter((a) => !a.internal)
      .map((a) => ({
        id: a.id,
        label: a.label,
        description: a.description,
      }));
  }

  /**
   * Exports all non-internal actions as provider-agnostic LLM tool definitions
   * (`Action === Tool`). Uses Zod v4's `io: 'input'` mode so fields with `.default()`
   * remain optional for the LLM, and strips `$schema` for API compatibility.
   */
  toolSchemas(): ToolSchema[] {
    const schemas: ToolSchema[] = [];

    for (const action of this.actionsById.values()) {
      if (action.internal) continue;

      let parameters: Record<string, unknown>;
      if (!action.inputSchema) {
        parameters = { type: 'object', properties: {} };
      } else {
        let raw: Record<string, unknown>;
        try {
          raw = z.toJSONSchema(action.inputSchema, { io: 'input' }) as Record<string, unknown>;
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          throw new Error(
            `Action "${action.id}": failed to convert inputSchema to JSON Schema: ${msg}`,
          );
        }
        const { $schema: _ignored, ...rest } = raw;
        if (rest.type !== 'object') {
          throw new Error(
            `Action "${action.id}": inputSchema must produce a JSON Schema with type "object" (got "${String(rest.type)}")`,
          );
        }
        parameters = rest;
      }

      schemas.push({
        name: action.id,
        description: action.description,
        parameters,
      });
    }

    return schemas;
  }

  async run(actionId: string, input: unknown, meta: RunMeta): Promise<RunReport> {
    const action = this.actionsById.get(actionId);
    if (!action) {
      return {
        result: failure('error', `Unknown action "${actionId}"`),
        journal: [],
      };
    }

    const rootRunId = randomUUID();
    const frozenMeta = Object.freeze({ ...meta });
    const journal: JournalEntry[] = [];
    const startedAt = Date.now();
    const controller = new AbortController();

    this.bus.emit('tool:start', {
      callId: rootRunId,
      toolName: action.id,
      label: action.label ?? action.id.toUpperCase(),
    });

    const result = await this.executeAction(
      action,
      input,
      frozenMeta,
      rootRunId,
      0,
      controller.signal,
      journal,
    );

    this.bus.emit('tool:end', {
      callId: rootRunId,
      toolName: action.id,
      ok: result.ok,
      durationMs: Date.now() - startedAt,
    });

    return { result, journal };
  }

  private async executeAction(
    action: AnyAction,
    rawInput: unknown,
    meta: RunMeta,
    rootRunId: string,
    depth: number,
    parentSignal: AbortSignal,
    journal: JournalEntry[],
  ): Promise<ActionResult> {
    if (parentSignal.aborted) {
      return failure('timeout', `Action "${action.id}" timed out or was aborted`);
    }

    if (!this.actionsById.has(action.id)) {
      try {
        this.assertRequiredCapabilities(action);
      } catch (error) {
        return failure('error', error instanceof Error ? error.message : String(error));
      }
    }

    let validatedInput = rawInput;
    if (action.inputSchema) {
      const parsed = action.inputSchema.safeParse(rawInput);
      if (!parsed.success) {
        return failure('error', `Invalid input for "${action.id}": ${parsed.error.message}`);
      }
      validatedInput = parsed.data;
    }

    const timeoutSignal =
      action.timeoutMs !== undefined ? AbortSignal.timeout(action.timeoutMs) : undefined;
    const signal = timeoutSignal
      ? AbortSignal.any([parentSignal, timeoutSignal])
      : parentSignal;

    if (signal.aborted) {
      return failure('timeout', `Action "${action.id}" timed out or was aborted`);
    }

    const ctx = this.createContext(action, meta, rootRunId, depth, signal, journal);

    let abortReject: (() => void) | undefined;
    const abortPromise = new Promise<ActionResult>((resolve) => {
      const onAbort = () => {
        resolve(failure('timeout', `Action "${action.id}" timed out or was aborted`));
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      abortReject = () => signal.removeEventListener('abort', onAbort);
    });

    let result: ActionResult;
    try {
      result = await Promise.race([action.run(ctx, validatedInput), abortPromise]);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      ctx.journal(`Unhandled error in "${action.id}": ${msg}`);
      result = failure('error', msg);
    } finally {
      abortReject?.();
    }

    const allowed = new Set<string>([...action.outcomes, ...KERNEL_OUTCOMES]);
    if (!allowed.has(result.outcome)) {
      const err = new Error(
        `Action "${action.id}" returned undeclared outcome "${result.outcome}"`,
      );
      this.bus.emit('system:error', { scope: 'workflow', error: err });
      return failure('error', err.message);
    }

    return result;
  }

  private createContext(
    action: AnyAction,
    meta: RunMeta,
    rootRunId: string,
    depth: number,
    signal: AbortSignal,
    journal: JournalEntry[],
  ): WorkflowContext {
    const log = (message: string) => {
      journal.push({ atMs: Date.now(), actionId: action.id, message });
      this.bus.emit('tool:progress', {
        callId: rootRunId,
        toolName: action.id,
        label: action.label ?? action.id.toUpperCase(),
        message,
      });
    };

    const confirm = async (question: string, options?: ConfirmOptions): Promise<boolean> => {
      if (signal.aborted) return false;
      const approved = await this.confirmPort({
        question,
        actionId: action.id,
        risk: options?.risk ?? 'normal',
        meta,
      });
      // Guard against a late "yes" arriving after timeout/abort so stale high-risk commands never run.
      return approved && !signal.aborted;
    };

    const perform = async (capability: string, input?: unknown): Promise<ActionResult> => {
      const bindings = this.bindings.get(capability) ?? [];
      if (bindings.length === 0) {
        return failure('error', `No active technique available for "${capability}"`);
      }

      const techCtx: TechniqueContext = { signal, journal: log, confirm };
      let lastFailure: ActionResult = failure('error', `All techniques failed for "${capability}"`);

      for (const binding of bindings) {
        if (signal.aborted) {
          return failure('timeout', `Capability "${capability}" aborted`);
        }
        try {
          const res = await binding.technique.execute(techCtx, input, binding.config);
          if (res.ok) {
            log(`${capability} via ${binding.techniqueId}: ok (${res.outcome})`);
            return res;
          }
          // Explicit user denial must stop immediately instead of failing over to a backup technique.
          if (res.outcome === 'cancelled') {
            log(`${capability} via ${binding.techniqueId}: cancelled — ${res.detail ?? 'user denied'}`);
            return res;
          }
          lastFailure = res;
          log(`${capability} via ${binding.techniqueId}: failed — ${res.detail ?? res.outcome}`);
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          lastFailure = failure('error', msg);
          log(`${capability} via ${binding.techniqueId}: threw — ${msg}`);
        }
      }

      return lastFailure;
    };

    const ctx: WorkflowContext = {
      actionId: action.id,
      signal,
      meta,

      run: (<TInput>(childAction: Action<TInput>, input?: TInput) =>
        this.executeAction(
          childAction as AnyAction,
          input,
          meta,
          rootRunId,
          depth + 1,
          signal,
          journal,
        )) as WorkflowContext['run'],

      perform,

      expect: async (childAction, expectedOutcome, options) => {
        if (!childAction.outcomes.includes(expectedOutcome)) {
          throw new Error(
            `expect("${childAction.id}", "${expectedOutcome}"): undeclared outcome (declared: ${childAction.outcomes.join(', ')})`,
          );
        }
        const deadline = Date.now() + options.timeoutMs;
        let lastOutcome = 'none';

        while (true) {
          const res = await this.executeAction(
            childAction as AnyAction,
            options.input,
            meta,
            rootRunId,
            depth + 1,
            signal,
            journal,
          );
          lastOutcome = res.outcome;
          if (res.ok && res.outcome === expectedOutcome) {
            return res;
          }
          if (signal.aborted || Date.now() >= deadline) {
            return failure(
              'timeout',
              `${childAction.id}: expected "${expectedOutcome}", last "${lastOutcome}"`,
            );
          }
          const remaining = Math.max(0, deadline - Date.now());
          await sleep(Math.min(options.everyMs, remaining), signal);
        }
      },

      withLock: async (key, fn) => {
        const current = this.locks.get(key);
        if (current && current.rootRunId !== rootRunId) {
          return failure('locked', `"${key}" is currently locked by "${current.actionId}"`);
        }
        const isOwner = !current;
        if (isOwner) {
          this.locks.set(key, { rootRunId, actionId: action.id });
        }
        try {
          return await fn();
        } finally {
          if (isOwner) this.locks.delete(key);
        }
      },

      confirm,

      notify: async (what) => {
        const isString = typeof what === 'string';
        const result: ActionResult = isString ? success('notified') : what;

        let text: string | undefined;
        if (isString) {
          text = what;
        } else {
          const template = this.settings.messages[action.id]?.[result.outcome];
          if (template) {
            text = interpolateTemplate(template, {
              ...(result.data ?? {}),
              detail: result.detail ?? '',
              action: action.id,
              outcome: result.outcome,
            });
          } else if (!result.ok) {
            const tag = action.label ?? action.id;
            text = `[${tag}] ${result.outcome}${result.detail ? `: ${result.detail}` : ''}`;
          }
        }

        if (!text) return result;

        // Rule: only the top-level action called by the user talks to the user.
        if (depth > 0) {
          log(`[nested notify suppressed] ${text}`);
          return result;
        }

        const sent = await perform('message.send', { text });
        if (!sent.ok) {
          log(`Notification delivery failed: ${sent.detail ?? sent.outcome}`);
        }
        return result;
      },

      setLabel: (label) => {
        this.bus.emit('tool:progress', {
          callId: rootRunId,
          toolName: action.id,
          label,
        });
      },

      journal: log,
    };

    return ctx;
  }
}
