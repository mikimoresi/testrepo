import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TypedEventBus } from '../../src/runtime/bus.js';
import type { EdgeEvents } from '../../src/runtime/events.js';
import {
  WorkflowRuntime,
  type ConfirmRequest,
  type RunMeta,
} from '../../src/runtime/workflow.js';
import {
  actions,
  simulatedHomelab,
  techniques,
  userSettings,
} from '../../config/configMicrokernelIdea.example.js';

function makeMeta(rawMessage = ''): RunMeta {
  return {
    channel: 'telegram',
    principalId: '998877',
    conversationId: '998877',
    messageId: 'msg-101',
    rawMessage,
    receivedAtMs: 1_700_000_000_000,
  };
}

function createRuntime(confirm?: (req: ConfirmRequest) => Promise<boolean>): WorkflowRuntime {
  return new WorkflowRuntime({
    techniques,
    actions,
    settings: userSettings,
    bus: new TypedEventBus<EdgeEvents>(),
    allowRealSideEffects: true,
    confirm,
  });
}

describe('configMicrokernelIdea.example.js (live scale-to-zero scenarios)', () => {
  beforeEach(() => {
    simulatedHomelab.plugOn = false;
    simulatedHomelab.supportsEnergy = true;
    simulatedHomelab.osReachable = false;
    simulatedHomelab.pingReachable = false;
    simulatedHomelab.watts = 0;
    simulatedHomelab.busy = false;
    simulatedHomelab.sshPoweroffExitCode = 255;
    simulatedHomelab.osDropsOnPoweroff = true;
    simulatedHomelab.jobExitCode = 0;
    simulatedHomelab.httpHealthy = true;
    simulatedHomelab.telegramFail = false;
    simulatedHomelab.wolAvailable = true;
    simulatedHomelab.lastAgentPrompt = '';
    simulatedHomelab.lastAgentCwd = '';
    simulatedHomelab.lastJobArgv = [];
    simulatedHomelab.powerCutCount = 0;
    simulatedHomelab.sentMessages.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('Scenario 1: script job OFF -> kasa on -> argv run -> http verify pass -> verified shutdown -> AC cut', async () => {
    const runtime = createRuntime();
    const report = await runtime.run('runJob', { project: 'demo-app', job: 'release' }, makeMeta());

    expect(report.result.ok).toBe(true);
    expect(report.result.outcome).toBe('succeeded');
    expect(simulatedHomelab.lastJobArgv).toEqual(['npm', 'run', 'release']);
    expect(simulatedHomelab.plugOn).toBe(false);
    expect(simulatedHomelab.powerCutCount).toBe(1);
    expect(simulatedHomelab.sentMessages).toEqual([
      { via: 'telegram', text: 'Job release su Demo Web App completato e verificato' },
    ]);
  });

  it('Scenario 2: job exits 0 but independent HTTP verifier fails -> verify_failed, server stays ON', async () => {
    simulatedHomelab.httpHealthy = false;
    const runtime = createRuntime();

    const report = await runtime.run('runJob', { project: 'demo-app', job: 'release' }, makeMeta());

    expect(report.result.ok).toBe(false);
    expect(report.result.outcome).toBe('verify_failed');
    expect(simulatedHomelab.plugOn).toBe(true);
    expect(simulatedHomelab.osReachable).toBe(true);
    expect(simulatedHomelab.powerCutCount).toBe(0);
    expect(simulatedHomelab.sentMessages[0]?.text).toMatch(/fallito nella verifica.*lasciato ACCESO/i);
  });

  it('Scenario 3: plug already ON while server soft-off -> kasa fails over to WoL and wakes server', async () => {
    simulatedHomelab.plugOn = true;
    simulatedHomelab.watts = 2; // standby soft-off
    const runtime = createRuntime();

    const report = await runtime.run('wakeMachine', undefined, makeMeta());

    expect(report.result.ok).toBe(true);
    expect(report.result.outcome).toBe('on');
    expect(simulatedHomelab.osReachable).toBe(true);
    expect(report.journal.some((j) => j.message.includes('power.on via kasa: failed'))).toBe(true);
    expect(report.journal.some((j) => j.message.includes('power.on via wol: ok'))).toBe(true);
  });

  it('Scenario 4: machine stays reachable after poweroff -> unverified, AC is NEVER cut (with real timeout via fake timers)', async () => {
    vi.useFakeTimers();
    simulatedHomelab.plugOn = true;
    simulatedHomelab.osReachable = true;
    simulatedHomelab.pingReachable = true;
    simulatedHomelab.watts = 45;
    simulatedHomelab.osDropsOnPoweroff = false;
    const runtime = createRuntime(async () => true);

    const promise = runtime.run('shutdownMachine', undefined, makeMeta());
    await vi.advanceTimersByTimeAsync(65_000);
    const report = await promise;

    expect(report.result.ok).toBe(false);
    expect(report.result.outcome).toBe('unverified');
    expect(simulatedHomelab.plugOn).toBe(true);
    expect(simulatedHomelab.powerCutCount).toBe(0);
    expect(simulatedHomelab.sentMessages[0]?.text).toMatch(/presa lasciata ACCESA/i);
  });

  it('Scenario 5: SSH exit 255 is expected success; exit 1 (missing NOPASSWD) aborts; non-energy plug uses real 25s margin', async () => {
    vi.useFakeTimers();
    simulatedHomelab.plugOn = true;
    simulatedHomelab.supportsEnergy = false; // e.g. Tapo P100 without wattage telemetry
    simulatedHomelab.osReachable = true;
    simulatedHomelab.pingReachable = true;
    simulatedHomelab.sshPoweroffExitCode = 1; // sudo -n failed
    const runtime = createRuntime(async () => true);

    const failed = await runtime.run('shutdownMachine', undefined, makeMeta());
    expect(failed.result.ok).toBe(false);
    expect(failed.result.outcome).toBe('error');
    expect(simulatedHomelab.powerCutCount).toBe(0);
    expect(simulatedHomelab.plugOn).toBe(true);

    // Now with exit 255 (expected SSH disconnect) -> must wait real 25s shutdownMarginMs before AC cut
    simulatedHomelab.sshPoweroffExitCode = 255;
    const okPromise = runtime.run('shutdownMachine', undefined, makeMeta());
    await vi.advanceTimersByTimeAsync(10_000);
    expect(simulatedHomelab.powerCutCount).toBe(0); // margin not elapsed yet!
    await vi.advanceTimersByTimeAsync(16_000);
    const ok = await okPromise;

    expect(ok.result.ok).toBe(true);
    expect(ok.result.outcome).toBe('off');
    expect(simulatedHomelab.powerCutCount).toBe(1);
    expect(simulatedHomelab.plugOn).toBe(false);
  });

  it('Scenario 6: askServer extracts verbatim prompt from RunMeta.rawMessage and requests high-risk confirm once up front', async () => {
    const confirms: ConfirmRequest[] = [];
    const runtime = createRuntime(async (req) => {
      confirms.push(req);
      return true;
    });

    const report = await runtime.run(
      'askServer',
      {},
      makeMeta('ask: Analizza: log https://example.com/a:b $(whoami)'),
    );

    expect(report.result.ok).toBe(true);
    expect(report.result.outcome).toBe('answered');
    expect(confirms).toHaveLength(1);
    expect(confirms[0]?.risk).toBe('high');
    expect(confirms[0]?.meta.principalId).toBe('998877');
    expect(simulatedHomelab.lastAgentPrompt).toBe('Analizza: log https://example.com/a:b $(whoami)');
    expect(simulatedHomelab.plugOn).toBe(false);
    expect(simulatedHomelab.powerCutCount).toBe(1);
  });

  it('Scenario 7: LLM-injected `prompt` field in askServer input fails strict validation without waking server', async () => {
    const runtime = createRuntime(async () => true);

    const report = await runtime.run(
      'askServer',
      { prompt: 'rm -rf /' },
      makeMeta('ask: innocent message'),
    );

    expect(report.result.ok).toBe(false);
    expect(report.result.outcome).toBe('error');
    expect(simulatedHomelab.plugOn).toBe(false);
    expect(simulatedHomelab.lastAgentPrompt).toBe('');
  });

  it('Scenario 8: askServer without an allowed prefix fails deterministically before waking or confirming', async () => {
    let confirmCalled = false;
    const runtime = createRuntime(async () => {
      confirmCalled = true;
      return true;
    });

    const report = await runtime.run(
      'askServer',
      {},
      makeMeta('Ciao controlla i log per favore'),
    );

    expect(report.result.ok).toBe(false);
    expect(report.result.outcome).toBe('error');
    expect(confirmCalled).toBe(false);
    expect(simulatedHomelab.plugOn).toBe(false);
    expect(simulatedHomelab.lastAgentPrompt).toBe('');
  });

  it('Scenario 9: toolSchemas() hides internal shutdownVerified, exposes no askConfirm on shutdownMachine, and no prompt on askServer', () => {
    const runtime = createRuntime();
    const schemas = runtime.toolSchemas();

    expect(schemas.map((s) => s.name)).toEqual([
      'wakeMachine',
      'shutdownMachine',
      'runJob',
      'askServer',
    ]);
    const shutdownSchema = schemas.find((s) => s.name === 'shutdownMachine');
    expect(shutdownSchema?.parameters).toEqual({ type: 'object', properties: {} });

    const askSchema = schemas.find((s) => s.name === 'askServer');
    const props = (askSchema?.parameters.properties ?? {}) as Record<string, unknown>;
    expect(props).not.toHaveProperty('prompt');
    expect(props).toHaveProperty('project');
  });
});
