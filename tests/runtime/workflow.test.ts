import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { z } from 'zod';
import { TypedEventBus } from '../../src/runtime/bus.js';
import type { EdgeEvents } from '../../src/runtime/events.js';
import {
  WorkflowRuntime,
  defineAction,
  defineTechnique,
  failure,
  success,
  type ConfirmRequest,
  type RunMeta,
} from '../../src/runtime/workflow.js';

const TEST_META: RunMeta = {
  channel: 'test',
  principalId: '123456',
  conversationId: 'chat-1',
  messageId: 'msg-1',
  rawMessage: 'ask: check logs',
  receivedAtMs: 1_700_000_000_000,
};

describe('WorkflowRuntime Micro-Kernel', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('infers technique config type from Zod schema and fails over across techniques in strict order', async () => {
    const calls: string[] = [];

    const primary = defineTechnique({
      id: 'primary',
      capability: 'transport.send',
      description: 'Primary transport',
      configSchema: z.object({ retries: z.number().int() }),
      async execute(_ctx, _input, config) {
        expectTypeOf(config).toEqualTypeOf<{ retries: number }>();
        calls.push(`primary:${config.retries}`);
        return failure('error', 'rate limited');
      },
    });

    const backup = defineTechnique({
      id: 'backup',
      capability: 'transport.send',
      description: 'Backup transport',
      configSchema: z.object({ endpoint: z.string() }),
      async execute(_ctx, _input, config) {
        calls.push(`backup:${config.endpoint}`);
        return success('sent', { via: 'backup' });
      },
    });

    const sendAction = defineAction({
      id: 'send',
      description: 'Send payload',
      label: 'SEND',
      requires: ['transport.send'],
      outcomes: ['sent'],
      run: (ctx) => ctx.perform('transport.send'),
    });

    const bus = new TypedEventBus<EdgeEvents>();
    const busEvents: string[] = [];
    bus.on('tool:start', (e) => {
      busEvents.push(`start:${e.toolName}:${e.label}`);
    });
    bus.on('tool:end', (e) => {
      busEvents.push(`end:${e.toolName}:${e.ok}`);
    });

    const runtime = new WorkflowRuntime({
      techniques: [primary, backup],
      actions: [sendAction],
      bus,
      settings: {
        techniques: { primary: { retries: 2 }, backup: { endpoint: 'fallback.local' } },
        capabilities: {
          'transport.send': { order: ['primary', 'backup'] },
        },
      },
    });

    const first = await runtime.run('send', undefined, TEST_META);
    expect(first.result).toEqual({ ok: true, outcome: 'sent', data: { via: 'backup' } });
    expect(calls).toEqual(['primary:2', 'backup:fallback.local']);
    expect(busEvents).toEqual(['start:send:SEND', 'end:send:true']);

    // Second run tries strict configured order again (no hidden technique cooldown)
    calls.length = 0;
    const second = await runtime.run('send', undefined, TEST_META);
    expect(second.result.ok).toBe(true);
    expect(calls).toEqual(['primary:2', 'backup:fallback.local']);
  });

  it('validates Action.requires at boot and freezes/propagates RunMeta to child runs', async () => {
    const missingCapAction = defineAction({
      id: 'needsPlug',
      description: 'Requires power.cut',
      requires: ['power.cut'],
      outcomes: ['ok'],
      run: async () => success('ok'),
    });

    expect(
      () =>
        new WorkflowRuntime({
          techniques: [],
          actions: [missingCapAction],
          bus: new TypedEventBus<EdgeEvents>(),
          settings: {},
        }),
    ).toThrow(/requires capability "power\.cut"/i);

    let childMeta: RunMeta | undefined;
    const child = defineAction({
      id: 'child',
      description: 'Reads meta',
      outcomes: ['ok'],
      run: async (ctx) => {
        childMeta = ctx.meta;
        expect(Object.isFrozen(ctx.meta)).toBe(true);
        return success('ok');
      },
    });

    const parent = defineAction({
      id: 'parent',
      description: 'Calls child',
      outcomes: ['ok'],
      run: (ctx) => ctx.run(child),
    });

    const runtime = new WorkflowRuntime({
      techniques: [],
      actions: [child, parent],
      bus: new TypedEventBus<EdgeEvents>(),
      settings: {},
    });

    const mutableMeta: { channel: string; principalId: string; rawMessage?: string; receivedAtMs: number } = {
      channel: 'telegram',
      principalId: '42',
      rawMessage: 'ask: original',
      receivedAtMs: 1_700_000_000_000,
    };
    const promise = runtime.run('parent', undefined, mutableMeta);
    // Mutating caller's object after run() cannot alter the frozen copy seen by actions
    mutableMeta.rawMessage = 'tampered';

    const report = await promise;
    expect(report.result.ok).toBe(true);
    expect(childMeta?.rawMessage).toBe('ask: original');
    expect(childMeta?.principalId).toBe('42');
  });

  it('passes ConfirmRequest (with risk + meta) to confirmPort and stops failover on cancelled', async () => {
    const calls: string[] = [];
    const confirmCalls: ConfirmRequest[] = [];

    const primary = defineTechnique({
      id: 'primary',
      capability: 'exec.run',
      description: 'Primary executor with confirmation',
      configSchema: z.object({}),
      async execute(ctx) {
        calls.push('primary');
        const allowed = await ctx.confirm('Run destructive command?', { risk: 'high' });
        if (!allowed) return failure('cancelled', 'user said no');
        return success('ran');
      },
    });

    const backup = defineTechnique({
      id: 'backup',
      capability: 'exec.run',
      description: 'Backup executor (must NOT run after explicit user cancel)',
      configSchema: z.object({}),
      async execute() {
        calls.push('backup');
        return success('ran');
      },
    });

    const runCmd = defineAction({
      id: 'runCmd',
      description: 'Execute remote command',
      outcomes: ['ran'],
      run: (ctx) => ctx.perform('exec.run'),
    });

    const runtime = new WorkflowRuntime({
      techniques: [primary, backup],
      actions: [runCmd],
      bus: new TypedEventBus<EdgeEvents>(),
      confirm: async (request) => {
        confirmCalls.push(request);
        return false;
      },
      settings: {
        techniques: { primary: {}, backup: {} },
        capabilities: { 'exec.run': { order: ['primary', 'backup'] } },
      },
    });

    const report = await runtime.run('runCmd', undefined, TEST_META);
    expect(report.result).toEqual({ ok: false, outcome: 'cancelled', detail: 'user said no' });
    expect(calls).toEqual(['primary']);
    expect(confirmCalls).toEqual([
      {
        question: 'Run destructive command?',
        actionId: 'runCmd',
        risk: 'high',
        meta: TEST_META,
      },
    ]);
  });

  it('exports provider-agnostic toolSchemas(), filtering internal actions and keeping defaults optional', async () => {
    const helper = defineAction({
      id: 'internalHelper',
      description: 'Internal-only action',
      internal: true,
      outcomes: ['ok'],
      run: async () => success('ok'),
    });

    const ping = defineAction({
      id: 'ping',
      description: 'Ping with no input',
      outcomes: ['pong'],
      run: async () => success('pong'),
    });

    const deploy = defineAction({
      id: 'deploy',
      description: 'Deploy target',
      outcomes: ['deployed'],
      inputSchema: z.object({
        target: z.enum(['staging', 'prod']),
        dryRun: z.boolean().default(false),
      }),
      run: async () => success('deployed'),
    });

    const runtime = new WorkflowRuntime({
      techniques: [],
      actions: [helper, ping, deploy],
      bus: new TypedEventBus<EdgeEvents>(),
      settings: {},
    });

    // Internal actions are hidden from listActions() and toolSchemas(), but still executable via run()
    expect(runtime.listActions().map((a) => a.id)).toEqual(['ping', 'deploy']);
    expect((await runtime.run('internalHelper', undefined, TEST_META)).result.ok).toBe(true);

    const schemas = runtime.toolSchemas();
    expect(schemas).toHaveLength(2);

    expect(schemas[0]).toEqual({
      name: 'ping',
      description: 'Ping with no input',
      parameters: { type: 'object', properties: {} },
    });

    const deployParams = schemas[1]!.parameters;
    expect(schemas[1]?.name).toBe('deploy');
    expect(deployParams).not.toHaveProperty('$schema');
    expect(deployParams.type).toBe('object');
    expect(deployParams.required).toEqual(['target']);
    expect(deployParams.properties).toMatchObject({
      target: { type: 'string', enum: ['staging', 'prod'] },
      dryRun: { type: 'boolean', default: false },
    });

    // Non-object top-level inputSchema must throw when exporting tool schemas
    const badTool = defineAction({
      id: 'badTool',
      description: 'Scalar input',
      outcomes: ['ok'],
      inputSchema: z.string(),
      run: async () => success('ok'),
    });
    const badRuntime = new WorkflowRuntime({
      techniques: [],
      actions: [badTool],
      bus: new TypedEventBus<EdgeEvents>(),
      settings: {},
    });
    expect(() => badRuntime.toolSchemas()).toThrow(/Action "badTool".*type "object"/);

    // Unrepresentable Zod types (e.g. z.date()) include the offending action ID in the error
    const dateTool = defineAction({
      id: 'dateTool',
      description: 'Unrepresentable date input',
      outcomes: ['ok'],
      inputSchema: z.object({ when: z.date() }),
      run: async () => success('ok'),
    });
    const dateRuntime = new WorkflowRuntime({
      techniques: [],
      actions: [dateTool],
      bus: new TypedEventBus<EdgeEvents>(),
      settings: {},
    });
    expect(() => dateRuntime.toolSchemas()).toThrow(/Action "dateTool"/);
  });

  it('turns a late confirm approval into false after action timeout/abort and skips child runs on aborted signal', async () => {
    let resolvePrompt!: (approved: boolean) => void;
    let observedApproval: boolean | undefined;
    let childStarted = false;

    const child = defineAction({
      id: 'neverStarts',
      description: 'Must not start when parent signal is already aborted',
      outcomes: ['ok'],
      run: async () => {
        childStarted = true;
        return success('ok');
      },
    });

    const gatedTech = defineTechnique({
      id: 'gated',
      capability: 'exec.run',
      description: 'Waits for confirm',
      configSchema: z.object({}),
      async execute(ctx) {
        observedApproval = await ctx.confirm('Proceed?', { risk: 'high' });
        return observedApproval ? success('ran') : failure('cancelled', 'aborted or denied');
      },
    });

    const slowAction = defineAction({
      id: 'slowAction',
      description: 'Times out before user replies',
      timeoutMs: 25,
      outcomes: ['ran'],
      async run(ctx) {
        const res = await ctx.perform('exec.run');
        await ctx.run(child);
        return res;
      },
    });

    const runtime = new WorkflowRuntime({
      techniques: [gatedTech],
      actions: [child, slowAction],
      bus: new TypedEventBus<EdgeEvents>(),
      confirm: () =>
        new Promise<boolean>((resolve) => {
          resolvePrompt = resolve;
        }),
      settings: {
        techniques: { gated: {} },
        capabilities: { 'exec.run': { order: ['gated'] } },
      },
    });

    const report = await runtime.run('slowAction', undefined, TEST_META);
    expect(report.result.outcome).toBe('timeout');

    // User approves late, AFTER timeout already aborted the action -> technique MUST see false, child MUST NOT run
    resolvePrompt(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(observedApproval).toBe(false);
    expect(childStarted).toBe(false);
  });

  it('polls with expect() until desired outcome or timeout using fake timers', async () => {
    vi.useFakeTimers();
    let attempts = 0;

    const probe = defineAction({
      id: 'probe',
      description: 'Probe readiness',
      outcomes: ['pending', 'ready'],
      run: async () => {
        attempts++;
        return attempts >= 3 ? success('ready') : success('pending');
      },
    });

    const waitReady = defineAction({
      id: 'waitReady',
      description: 'Wait until ready',
      outcomes: ['ready'],
      run: (ctx) => ctx.expect(probe, 'ready', { everyMs: 1_000, timeoutMs: 5_000 }),
    });

    const runtime = new WorkflowRuntime({
      techniques: [],
      actions: [probe, waitReady],
      bus: new TypedEventBus<EdgeEvents>(),
      settings: {},
    });

    const promise = runtime.run('waitReady', undefined, TEST_META);
    await vi.advanceTimersByTimeAsync(2_000);
    const report = await promise;

    expect(report.result).toEqual({ ok: true, outcome: 'ready' });
    expect(attempts).toBe(3);
  });

  it('supports re-entrant locks within the same root run while blocking concurrent runs', async () => {
    let releaseInner!: () => void;
    const gate = new Promise<void>((r) => {
      releaseInner = r;
    });

    const child = defineAction({
      id: 'child',
      description: 'Nested locked action',
      outcomes: ['done'],
      run: (ctx) =>
        ctx.withLock('shared-resource', async () => {
          await gate;
          return success('done');
        }),
    });

    const parent = defineAction({
      id: 'parent',
      description: 'Parent locked action',
      outcomes: ['done'],
      run: (ctx) => ctx.withLock('shared-resource', () => ctx.run(child)),
    });

    const rival = defineAction({
      id: 'rival',
      description: 'Concurrent contender',
      outcomes: ['done'],
      run: (ctx) => ctx.withLock('shared-resource', async () => success('done')),
    });

    const runtime = new WorkflowRuntime({
      techniques: [],
      actions: [child, parent, rival],
      bus: new TypedEventBus<EdgeEvents>(),
      settings: {},
    });

    const parentPromise = runtime.run('parent', undefined, TEST_META);
    // Flush microtasks so parent holds the lock and enters child re-entrantly
    await Promise.resolve();
    const rivalReport = await runtime.run('rival', undefined, TEST_META);
    expect(rivalReport.result.ok).toBe(false);
    expect(rivalReport.result.outcome).toBe('locked');

    releaseInner();
    const parentReport = await parentPromise;
    expect(parentReport.result).toEqual({ ok: true, outcome: 'done' });
  });

  it('denies confirm() by default and sends notify() only from top-level actions', async () => {
    const sentMessages: string[] = [];
    const messenger = defineTechnique({
      id: 'chat',
      capability: 'message.send',
      description: 'Mock chat',
      configSchema: z.object({}),
      async execute(_ctx, input) {
        sentMessages.push((input as { text: string }).text);
        return success('sent');
      },
    });

    const inner = defineAction({
      id: 'inner',
      description: 'Inner action',
      outcomes: ['failed_step'],
      run: async (ctx) => ctx.notify(failure('failed_step', 'disk full')),
    });

    const outer = defineAction({
      id: 'outer',
      description: 'Outer action',
      outcomes: ['done'],
      run: async (ctx) => {
        const confirmed = await ctx.confirm('Proceed?');
        if (!confirmed) return ctx.notify(failure('cancelled', 'denied by default'));
        await ctx.run(inner);
        return ctx.notify(success('done'));
      },
    });

    // 1. Default confirmPort denies safely
    const safeRuntime = new WorkflowRuntime({
      techniques: [messenger],
      actions: [inner, outer],
      bus: new TypedEventBus<EdgeEvents>(),
      settings: {
        techniques: { chat: {} },
        messages: {
          outer: { cancelled: 'Stopped: {detail}', done: 'All good' },
          inner: { failed_step: 'INNER SHOULD NOT SPAM: {detail}' },
        },
      },
    });

    const denied = await safeRuntime.run('outer', undefined, TEST_META);
    expect(denied.result.outcome).toBe('cancelled');
    expect(sentMessages).toEqual(['Stopped: denied by default']);

    // 2. When confirmed, nested inner.notify() is suppressed; only outer sends
    sentMessages.length = 0;
    const approvedRuntime = new WorkflowRuntime({
      techniques: [messenger],
      actions: [inner, outer],
      bus: new TypedEventBus<EdgeEvents>(),
      confirm: async () => true,
      settings: {
        techniques: { chat: {} },
        messages: {
          outer: { done: 'All good' },
          inner: { failed_step: 'INNER SHOULD NOT SPAM: {detail}' },
        },
      },
    });

    const ok = await approvedRuntime.run('outer', undefined, TEST_META);
    expect(ok.result.outcome).toBe('done');
    expect(sentMessages).toEqual(['All good']);
    expect(ok.journal.some((j) => j.message.includes('nested notify suppressed'))).toBe(true);
  });

  it('catches undeclared outcomes as kernel errors and emits system:error', async () => {
    const buggy = defineAction({
      id: 'buggy',
      description: 'Returns undeclared outcome',
      outcomes: ['valid'],
      run: async () => success('typo_outcome'),
    });

    const bus = new TypedEventBus<EdgeEvents>();
    const errors: Error[] = [];
    bus.on('system:error', (e) => {
      errors.push(e.error);
    });

    const runtime = new WorkflowRuntime({
      techniques: [],
      actions: [buggy],
      bus,
      settings: {},
    });

    const report = await runtime.run('buggy', undefined, TEST_META);
    expect(report.result.ok).toBe(false);
    expect(report.result.outcome).toBe('error');
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/undeclared outcome/i);
  });
});
