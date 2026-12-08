import { beforeEach, describe, expect, it } from 'vitest';
import { TypedEventBus } from '../../src/runtime/bus.js';
import type { EdgeEvents } from '../../src/runtime/events.js';
import { WorkflowRuntime, type ConfirmRisk } from '../../src/runtime/workflow.js';
import {
  actions,
  simulatedHomelab,
  techniques,
  userSettings,
} from '../../config/configMicrokernelIdea.example.js';

describe('configMicrokernelIdea.example.js (live end-to-end scenarios)', () => {
  beforeEach(() => {
    simulatedHomelab.powered = false;
    simulatedHomelab.busy = false;
    simulatedHomelab.testsPass = true;
    simulatedHomelab.telegramFail = false;
    simulatedHomelab.agentNeedsExec = false;
    simulatedHomelab.lastAgentPrompt = '';
    simulatedHomelab.lastAgentCwd = '';
    simulatedHomelab.sentMessages.length = 0;
  });

  it('Scenario 1 (shell): homelab OFF -> wakes via GPIO -> tests -> releases -> shuts down via SSH', async () => {
    const bus = new TypedEventBus<EdgeEvents>();
    const labels: string[] = [];
    bus.on('tool:progress', (e) => {
      if (!e.message) labels.push(e.label);
    });

    const runtime = new WorkflowRuntime({
      techniques,
      actions,
      settings: userSettings,
      bus,
    });

    const report = await runtime.run('releaseProject', { project: 'demo-app' });

    expect(report.result.ok).toBe(true);
    expect(report.result.outcome).toBe('released');
    expect(simulatedHomelab.powered).toBe(false);
    expect(labels).toEqual(['WAKING', 'TESTING', 'RELEASING', 'SHUTDOWN']);
    expect(simulatedHomelab.sentMessages).toEqual([
      {
        via: 'telegram',
        text: 'Rilascio di Demo Web App completato (https://git.example.com/demo-app/pull/42)',
      },
    ]);
  });

  it('Scenario 2 (failover): tests fail + confirm denied -> cancelled, stays ON, Telegram fails over to email', async () => {
    simulatedHomelab.testsPass = false;
    simulatedHomelab.telegramFail = true;

    const runtime = new WorkflowRuntime({
      techniques,
      actions,
      settings: userSettings,
      bus: new TypedEventBus<EdgeEvents>(),
      confirm: async () => false,
    });

    const report = await runtime.run('releaseProject', { project: 'demo-app' });

    expect(report.result.ok).toBe(false);
    expect(report.result.outcome).toBe('cancelled');
    expect(simulatedHomelab.powered).toBe(true);
    expect(simulatedHomelab.sentMessages).toEqual([
      {
        via: 'email',
        text: 'Rilascio di Demo Web App annullato (2 unit tests failed)',
      },
    ]);
  });

  it('Scenario 3 (already ON): skips wake -> releases -> leaves homelab ON', async () => {
    simulatedHomelab.powered = true;

    const runtime = new WorkflowRuntime({
      techniques,
      actions,
      settings: userSettings,
      bus: new TypedEventBus<EdgeEvents>(),
    });

    const report = await runtime.run('releaseProject', { project: 'demo-app' });

    expect(report.result.ok).toBe(true);
    expect(report.result.outcome).toBe('released');
    expect(simulatedHomelab.powered).toBe(true);
    expect(simulatedHomelab.sentMessages).toHaveLength(1);
  });

  it('Scenario 4 (agent_skill + closed extras enum): builds safe prompt with crawler extra and returns PR URL', async () => {
    const runtime = new WorkflowRuntime({
      techniques,
      actions,
      settings: userSettings,
      bus: new TypedEventBus<EdgeEvents>(),
    });

    const report = await runtime.run('releaseProject', {
      project: 'demo-suite',
      extras: ['crawler'],
    });

    expect(report.result.ok).toBe(true);
    expect(report.result.outcome).toBe('released');
    expect(simulatedHomelab.lastAgentCwd).toBe('/srv/workspace/demo-suite');
    expect(simulatedHomelab.lastAgentPrompt).toContain('and also release the companion crawler worker');
    expect(simulatedHomelab.powered).toBe(false);
    expect(simulatedHomelab.sentMessages).toEqual([
      {
        via: 'telegram',
        text: 'Rilascio di Demo Suite completato (https://git.example.com/demo-suite/pull/99)',
      },
    ]);
  });

  it('Scenario 5 (askServer verbatim + high-risk confirm on-demand): prompts high-risk confirm via TechniqueContext only when remote agent needs exec', async () => {
    simulatedHomelab.agentNeedsExec = true;
    const requestedRisks: ConfirmRisk[] = [];

    const runtime = new WorkflowRuntime({
      techniques,
      actions,
      settings: userSettings,
      bus: new TypedEventBus<EdgeEvents>(),
      confirm: async (_q, _actionId, risk) => {
        requestedRisks.push(risk);
        return true; // simulated valid step-up check (e.g. PIN)
      },
    });

    const report = await runtime.run('askServer', {
      prompt: 'Analizza i log di ieri e spiega picco latenza',
    });

    expect(report.result.ok).toBe(true);
    expect(report.result.outcome).toBe('answered');
    expect(requestedRisks).toEqual(['high']);
    // No project specified -> falls back to workspaceRoot
    expect(simulatedHomelab.lastAgentCwd).toBe('/srv/workspace');
    expect(simulatedHomelab.lastAgentPrompt).toBe('Analizza i log di ieri e spiega picco latenza');
    expect(simulatedHomelab.powered).toBe(false);

    // Only user-facing actions are exported as LLM tools (internal helpers are hidden)
    const schemas = runtime.toolSchemas();
    expect(schemas.map((s) => s.name)).toEqual([
      'wakeMainMachine',
      'shutdownMainMachine',
      'releaseProject',
      'askServer',
    ]);
    expect(schemas.every((s) => s.parameters.type === 'object')).toBe(true);
  });

  it('Scenario 5b (askServer high-risk confirm denied): returns cancelled and shuts down homelab if we woke it', async () => {
    simulatedHomelab.agentNeedsExec = true;
    const requestedRisks: ConfirmRisk[] = [];

    const runtime = new WorkflowRuntime({
      techniques,
      actions,
      settings: userSettings,
      bus: new TypedEventBus<EdgeEvents>(),
      confirm: async (_q, _actionId, risk) => {
        requestedRisks.push(risk);
        return false;
      },
    });

    const report = await runtime.run('askServer', {
      prompt: 'Analizza i log di ieri e spiega picco latenza',
    });

    expect(report.result.ok).toBe(false);
    expect(report.result.outcome).toBe('cancelled');
    expect(requestedRisks).toEqual(['high']);
    expect(simulatedHomelab.powered).toBe(false);
  });
});
