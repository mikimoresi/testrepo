/**
 * Deterministic direct-prompt prefix parser.
 *
 * Security invariant (ADR-005):
 * - Runs against the ORIGINAL channel message text (`RunMeta.rawMessage`), never LLM output.
 * - Matches only against an explicit closed allowlist of prefixes followed by `:`.
 * - Preserves the prompt payload byte-for-byte after the colon (stripping only leading
 *   horizontal whitespace right after `:`); zero sanitization, zero trimming of newlines,
 *   trailing whitespace, colons, quotes, or shell metacharacters.
 */

export interface DirectPromptMatch {
  prefix: string;
  prompt: string;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function parseDirectPrompt(
  raw: string,
  prefixes: readonly string[],
): DirectPromptMatch | null {
  const validPrefixes = prefixes
    .map((p) => p.trim())
    .filter((p) => p.length > 0)
    // Match longest prefix first so e.g. "ask-dev" is not shadowed by "ask".
    .sort((a, b) => b.length - a.length);

  if (validPrefixes.length === 0) return null;

  const alternation = validPrefixes.map(escapeRegExp).join('|');
  const pattern = new RegExp(`^[ \\t]*(${alternation})[ \\t]*:`, 'i');
  const match = pattern.exec(raw);
  if (!match || !match[1]) return null;

  const afterColon = raw.slice(match[0].length);
  const prompt = afterColon.replace(/^[ \t]+/, '');
  if (!/\S/.test(prompt)) return null;

  return {
    prefix: match[1].toLowerCase(),
    prompt,
  };
}
