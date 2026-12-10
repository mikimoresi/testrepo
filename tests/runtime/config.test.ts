import { describe, expect, it } from 'vitest';
import { parseKernelConfig } from '../../src/runtime/config.js';

describe('parseKernelConfig (Micro-Kernel)', () => {
  it('provides safe headless provider-agnostic defaults when env is empty', () => {
    const cfg = parseKernelConfig({});

    expect(cfg.displayDriver).toBe('none');
    expect(cfg.allowRealHardware).toBe(false);
    expect(cfg.settingsPath).toBe('config/aikira.json');
    expect(cfg.sim.port).toBe(8080);
    expect(cfg.telegram.allowedUserIds).toEqual([]);
    expect(cfg.agent.models).toEqual({});
    expect(cfg.agent.failoverCooldownMs).toBe(60_000);
    expect(cfg.agent.memoryMaxTurns).toBe(10);
  });

  it('auto-populates agent.models from whichever provider API keys are present in env', () => {
    const cfg = parseKernelConfig({
      GEMINI_API_KEY: 'g-key',
      ANTHROPIC_API_KEY: 'a-key',
      OPENAI_API_KEY: 'o-key',
    });

    expect(Object.keys(cfg.agent.models).sort()).toEqual([
      'anthropic-default',
      'gemini-default',
      'openai-default',
    ]);
    expect(cfg.agent.models['gemini-default']?.apiKey).toBe('g-key');
    expect(cfg.agent.models['anthropic-default']?.provider).toBe('anthropic');
    expect(cfg.agent.models['openai-default']?.priority).toBe(80);
  });

  it('parses AIKIRA_CONFIG_PATH, DISPLAY_DRIVER, and numeric TELEGRAM_ALLOWED_USER_IDS cleanly', () => {
    const cfg = parseKernelConfig({
      AIKIRA_CONFIG_PATH: 'config/custom.json',
      DISPLAY_DRIVER: 'web',
      TELEGRAM_BOT_TOKEN: '123:secret',
      TELEGRAM_ALLOWED_USER_IDS: ' 123456, 789012 , ',
    });
    expect(cfg.settingsPath).toBe('config/custom.json');
    expect(cfg.displayDriver).toBe('web');
    expect(cfg.telegram.allowedUserIds).toEqual([123456, 789012]);
  });

  it('fails closed when TELEGRAM_BOT_TOKEN is set with an empty allowlist', () => {
    expect(() =>
      parseKernelConfig({ TELEGRAM_BOT_TOKEN: '123:secret' }),
    ).toThrow(/TELEGRAM_ALLOWED_USER_IDS/i);
    expect(() =>
      parseKernelConfig({ TELEGRAM_BOT_TOKEN: '123:secret', TELEGRAM_ALLOWED_USER_IDS: ' , ' }),
    ).toThrow(/TELEGRAM_ALLOWED_USER_IDS/i);
  });

  it('treats empty string env values as unset so defaults apply', () => {
    const cfg = parseKernelConfig({ SIM_PORT: '', MODEL_FAILOVER_COOLDOWN_MS: '  ', DISPLAY_DRIVER: '' });
    expect(cfg.sim.port).toBe(8080);
    expect(cfg.agent.failoverCooldownMs).toBe(60_000);
    expect(cfg.displayDriver).toBe('none');
  });

  it('rejects non-numeric Telegram IDs, invalid ports, and unknown display drivers', () => {
    expect(() =>
      parseKernelConfig({ TELEGRAM_ALLOWED_USER_IDS: '12345,notanumber' }),
    ).toThrow(/TELEGRAM_ALLOWED_USER_IDS/i);
    expect(() => parseKernelConfig({ SIM_PORT: '99999' })).toThrow();
    expect(() => parseKernelConfig({ DISPLAY_DRIVER: 'hdmi' })).toThrow();
  });
});
