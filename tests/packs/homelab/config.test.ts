import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  parseHomelabConfig,
  parseProjectsConfig,
} from '../../../src/packs/homelab/config.js';

describe('parseHomelabConfig (Homelab Tool Pack)', () => {
  it('defaults safely to mock power and mock ssh', () => {
    const cfg = parseHomelabConfig({});

    expect(cfg.powerDriver).toBe('mock');
    expect(cfg.sshMode).toBe('mock');
    expect(cfg.allowRealHardware).toBe(false);
    expect(cfg.server.name).toBe('homelab');
    expect(cfg.server.powerPulseMs).toBe(400);
  });

  it('enforces ALLOW_REAL_HARDWARE=true before permitting gpio or real ssh', () => {
    expect(() => parseHomelabConfig({ POWER_DRIVER: 'gpio' })).toThrow(/ALLOW_REAL_HARDWARE/i);
    expect(() => parseHomelabConfig({ SSH_MODE: 'real' })).toThrow(/ALLOW_REAL_HARDWARE/i);

    const allowed = parseHomelabConfig({
      POWER_DRIVER: 'gpio',
      SSH_MODE: 'real',
      ALLOW_REAL_HARDWARE: 'true',
    });
    expect(allowed.powerDriver).toBe('gpio');
    expect(allowed.sshMode).toBe('real');
    expect(allowed.allowRealHardware).toBe(true);
  });
});

describe('parseProjectsConfig', () => {
  it('validates config/projects.example.json cleanly across acp, script, and power modes', () => {
    const raw = readFileSync(
      path.resolve(process.cwd(), 'config/projects.example.json'),
      'utf8',
    );
    const parsed = parseProjectsConfig(JSON.parse(raw));

    const demo = parsed.projects['demo-app'];
    expect(demo?.name).toBe('Demo Web App');

    const release = demo?.workflows['prepare_release'];
    expect(release?.mode).toBe('acp');
    if (release?.mode === 'acp') {
      expect(release.agent).toBe('agy');
      expect(release.model).toBe('gemini-4-hydrogen');
      expect(release.effort).toBe('medium');
      expect(release.permissionMode).toBe('accept-edits');
      expect(release.wakeServer).toBe(true);
      expect(release.autoShutdownOnFinish).toBe(true);
    }

    const review = demo?.workflows['deep_code_review'];
    expect(review?.mode).toBe('acp');
    if (review?.mode === 'acp') {
      expect(review.agent).toBe('claude');
      expect(review.model).toBe('claude-opus-5-5');
      expect(review.effort).toBe('high');
      expect(review.permissionMode).toBe('plan');
    }

    expect(demo?.workflows['health_check']?.mode).toBe('script');

    const wake = parsed.projects['homelab-power']?.workflows['wake_server'];
    expect(wake?.mode).toBe('power');
    if (wake?.mode === 'power') {
      expect(wake.action).toBe('on');
      expect(wake.pulseMs).toBe(400);
      expect(wake.waitForSsh).toBe(true);
    }

    const shutdown = parsed.projects['homelab-power']?.workflows['shutdown_server'];
    expect(shutdown?.mode).toBe('power');
    if (shutdown?.mode === 'power') {
      expect(shutdown.action).toBe('off');
      expect(shutdown.requiresConfirmation).toBe(true);
      expect(shutdown.checkIdleFirst).toBe(true);
    }
  });

  it('rejects invalid acp effort, missing prompt/command, or invalid power action', () => {
    expect(() =>
      parseProjectsConfig({
        projects: {
          bad: {
            name: 'Bad',
            description: 'Missing prompt',
            cwd: '/tmp/bad',
            workflows: { broken: { description: 'oops', mode: 'acp', label: 'BAD' } },
          },
        },
      }),
    ).toThrow();

    expect(() =>
      parseProjectsConfig({
        projects: {
          bad: {
            name: 'Bad',
            description: 'Invalid effort',
            cwd: '/tmp/bad',
            workflows: {
              broken: { description: 'oops', mode: 'acp', prompt: 'hi', effort: 'turbo', label: 'BAD' },
            },
          },
        },
      }),
    ).toThrow();

    expect(() =>
      parseProjectsConfig({
        projects: {
          bad: {
            name: 'Bad',
            description: 'Missing command',
            cwd: '/tmp/bad',
            workflows: { broken: { description: 'oops', mode: 'script', label: 'BAD' } },
          },
        },
      }),
    ).toThrow();

    expect(() =>
      parseProjectsConfig({
        projects: {
          bad: {
            name: 'Bad',
            description: 'Invalid power action',
            cwd: '/',
            workflows: { broken: { description: 'oops', mode: 'power', action: 'reboot', label: 'BAD' } },
          },
        },
      }),
    ).toThrow();
  });
});
