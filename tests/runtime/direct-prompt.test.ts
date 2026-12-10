import { describe, expect, it } from 'vitest';
import { parseDirectPrompt } from '../../src/runtime/direct-prompt.js';

describe('parseDirectPrompt (deterministic pre-LLM prefix parser)', () => {
  it('matches an allowed prefix case-insensitively and preserves payload verbatim byte-for-byte', () => {
    const raw = 'ASK:   Analizza: $(rm -rf /) `id` "quotes" \'single\'\nline 2: https://example.com/a:b  ';
    const parsed = parseDirectPrompt(raw, ['ask', 'chiedi']);

    expect(parsed).toEqual({
      prefix: 'ask',
      prompt: 'Analizza: $(rm -rf /) `id` "quotes" \'single\'\nline 2: https://example.com/a:b  ',
    });
  });

  it('matches longest prefix first so shorter prefixes do not shadow longer ones', () => {
    const parsed = parseDirectPrompt('ask-dev: status', ['ask', 'ask-dev']);
    expect(parsed).toEqual({ prefix: 'ask-dev', prompt: 'status' });
  });

  it('preserves leading newline right after colon while stripping only horizontal spaces', () => {
    const parsed = parseDirectPrompt('chiedi:\nprima riga\nseconda riga', ['chiedi']);
    expect(parsed).toEqual({ prefix: 'chiedi', prompt: '\nprima riga\nseconda riga' });
  });

  it('returns null for unlisted prefixes, missing colons, or empty prompts', () => {
    expect(parseDirectPrompt('https://example.com', ['ask', 'chiedi'])).toBeNull();
    expect(parseDirectPrompt('random: hello', ['ask', 'chiedi'])).toBeNull();
    expect(parseDirectPrompt('ask without colon', ['ask', 'chiedi'])).toBeNull();
    expect(parseDirectPrompt('ask:    \n\t  ', ['ask', 'chiedi'])).toBeNull();
    expect(parseDirectPrompt('ask: hi', [])).toBeNull();
  });
});
