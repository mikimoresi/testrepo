import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAikiraSettingsFile, parseAikiraSettings } from '../../src/workflows/settings.js';

describe('parseAikiraSettings (unified config/aikira.json schema)', () => {
  it('validates config/aikira.example.json cleanly across machine, capabilities, and jobs', () => {
    const raw = readFileSync(
      path.resolve(process.cwd(), 'config/aikira.example.json'),
      'utf8',
    );
    const parsed = parseAikiraSettings(JSON.parse(raw));

    expect(parsed.machine.name).toBe('homelab');
    expect(parsed.machine.host).toBe('192.0.2.10');
    expect(parsed.capabilities['power.on']?.order).toEqual(['kasa', 'wol']);
    expect(parsed.capabilities['os.shutdown']?.order).toEqual(['ssh']);
    expect(parsed.capabilities['power.cut']?.order).toEqual(['kasa']);

    const demoAppRelease = parsed.projects['demo-app']?.jobs['release'];
    expect(demoAppRelease?.run.kind).toBe('script');
    if (demoAppRelease?.run.kind === 'script') {
      expect(demoAppRelease.run.argv).toEqual(['npm', 'run', 'release']);
    }
    expect(demoAppRelease?.verify).toHaveLength(1);
    expect(demoAppRelease?.afterSuccess).toBe('restore');

    const suiteRelease = parsed.projects['demo-suite']?.jobs['prepare_release'];
    expect(suiteRelease?.run.kind).toBe('agent');
    if (suiteRelease?.run.kind === 'agent') {
      expect(suiteRelease.run.agent).toBe('agy');
      expect(suiteRelease.run.effort).toBe('medium');
    }
    expect(suiteRelease?.verify).toHaveLength(2);
  });

  it('fails fast when config file does not exist (never silently falls back to example)', () => {
    expect(() => loadAikiraSettingsFile('/nonexistent/path/aikira.json')).toThrow(
      /not found/i,
    );
  });

  it('rejects jobs without verify checks, shell strings, non-http(s) URLs, legacy power keys, and top-level typos', () => {
    const baseMachine = { host: '192.0.2.10' };

    // Missing verify checks (P0 invariant)
    expect(() =>
      parseAikiraSettings({
        machine: baseMachine,
        projects: {
          app: {
            name: 'App',
            description: 'No verifiers',
            cwd: '/srv/app',
            jobs: {
              broken: {
                description: 'oops',
                label: 'BAD',
                run: { kind: 'script', argv: ['npm', 'test'] },
                verify: [],
              },
            },
          },
        },
      }),
    ).toThrow();

    // String command instead of argv array (P0 no shell interpolation)
    expect(() =>
      parseAikiraSettings({
        machine: baseMachine,
        projects: {
          app: {
            name: 'App',
            description: 'String command',
            cwd: '/srv/app',
            jobs: {
              broken: {
                description: 'oops',
                label: 'BAD',
                run: { kind: 'script', command: 'npm test' },
                verify: [{ kind: 'http', url: 'https://example.com' }],
              },
            },
          },
        },
      }),
    ).toThrow();

    // Non-http(s) URL scheme rejected
    expect(() =>
      parseAikiraSettings({
        machine: baseMachine,
        projects: {
          app: {
            name: 'App',
            description: 'Bad URL scheme',
            cwd: '/srv/app',
            jobs: {
              broken: {
                description: 'oops',
                label: 'BAD',
                run: { kind: 'script', argv: ['npm', 'test'] },
                verify: [{ kind: 'http', url: 'file:///etc/passwd' }],
              },
            },
          },
        },
      }),
    ).toThrow();

    // Legacy `mode: 'power'` rejected even when valid run + verify are present (strictObject)
    expect(() =>
      parseAikiraSettings({
        machine: baseMachine,
        projects: {
          power: {
            name: 'Power',
            description: 'Legacy key',
            cwd: '/',
            jobs: {
              wake: {
                description: 'oops',
                label: 'WAKE',
                mode: 'power',
                run: { kind: 'script', argv: ['true'] },
                verify: [{ kind: 'http', url: 'https://example.com' }],
              },
            },
          },
        },
      }),
    ).toThrow(/mode|unrecognized/i);

    // Top-level strictObject catches misspelled keys (e.g. `capabilitis`)
    expect(() =>
      parseAikiraSettings({
        machine: baseMachine,
        capabilitis: {},
      }),
    ).toThrow(/capabilitis|unrecognized/i);
  });
});
