import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  resolveBindings,
  validateMessages,
  workflowSettingsSchema,
} from '../../src/runtime/workflow-settings.js';
import { defineAction, defineTechnique, success } from '../../src/runtime/workflow.js';

const techAlpha = defineTechnique({
  id: 'alpha',
  capability: 'demo.ping',
  description: 'Primary transport',
  configSchema: z.object({ host: z.string(), timeoutMs: z.number().default(1000) }),
  async execute() {
    return success('ok');
  },
});

const techBeta = defineTechnique({
  id: 'beta',
  capability: 'demo.ping',
  description: 'Backup transport',
  configSchema: z.object({ retries: z.number().default(2) }),
  async execute() {
    return success('ok');
  },
});

describe('workflow-settings (resolveBindings + validateMessages)', () => {
  it('binds active techniques in explicit order, applies Zod defaults and overrides', () => {
    const settings = workflowSettingsSchema.parse({
      techniques: {
        alpha: { host: '10.0.0.1' },
        beta: {},
      },
      capabilities: {
        'demo.ping': {
          order: ['beta', 'alpha'],
          override: { alpha: { timeoutMs: 2500 } },
        },
      },
    });

    const bindings = resolveBindings([techAlpha, techBeta], settings).get('demo.ping')!;
    expect(bindings.map((b) => b.techniqueId)).toEqual(['beta', 'alpha']);
    expect(bindings[0]?.config).toEqual({ retries: 2 });
    expect(bindings[1]?.config).toEqual({ host: '10.0.0.1', timeoutMs: 2500 });
  });

  it('rejects unknown/removed capability setting keys (like legacy cooldownMs) fail-fast', () => {
    expect(() =>
      workflowSettingsSchema.parse({
        techniques: { alpha: { host: '10.0.0.1' } },
        capabilities: {
          'demo.ping': {
            order: ['alpha'],
            cooldownMs: 30_000,
          },
        },
      }),
    ).toThrow(/cooldownMs|unrecognized/i);
  });

  it('uses active techniques in registration order when capability is omitted from settings', () => {
    const settings = workflowSettingsSchema.parse({
      techniques: { alpha: { host: '10.0.0.1' } },
    });

    const bindings = resolveBindings([techAlpha, techBeta], settings).get('demo.ping')!;
    expect(bindings.map((b) => b.techniqueId)).toEqual(['alpha']);
  });

  it('fails fast with clear errors for unknown, inactive, or invalid technique configs', () => {
    const unknownOrder = workflowSettingsSchema.parse({
      techniques: { alpha: { host: '10.0.0.1' } },
      capabilities: { 'demo.ping': { order: ['typo_id'] } },
    });
    expect(() => resolveBindings([techAlpha, techBeta], unknownOrder)).toThrow(/typo_id/);

    const inactiveOrder = workflowSettingsSchema.parse({
      techniques: { alpha: { host: '10.0.0.1' } },
      capabilities: { 'demo.ping': { order: ['beta'] } },
    });
    expect(() => resolveBindings([techAlpha, techBeta], inactiveOrder)).toThrow(/not enabled/i);

    const invalidParams = workflowSettingsSchema.parse({
      techniques: { alpha: { host: 123 } },
    });
    expect(() => resolveBindings([techAlpha], invalidParams)).toThrow(/demo\.ping\/alpha/);
  });

  it('validates configured outcome messages against declared and kernel outcomes', () => {
    const pingAction = defineAction({
      id: 'ping',
      description: 'Ping',
      outcomes: ['alive', 'dead'],
      run: async () => success('alive'),
    });

    const valid = workflowSettingsSchema.parse({
      messages: { ping: { alive: 'UP', timeout: 'Timed out: {detail}' } },
    });
    expect(() => validateMessages([pingAction], valid)).not.toThrow();

    const invalidOutcome = workflowSettingsSchema.parse({
      messages: { ping: { bogus: 'nope' } },
    });
    expect(() => validateMessages([pingAction], invalidOutcome)).toThrow(/undeclared outcome/i);

    const unknownAction = workflowSettingsSchema.parse({
      messages: { ghost: { error: 'nope' } },
    });
    expect(() => validateMessages([pingAction], unknownAction)).toThrow(/unknown action/i);
  });
});
