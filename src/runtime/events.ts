/**
 * Kernel event contract for the Edge Companion runtime.
 * 100% domain-agnostic: knows nothing about displays, SSH, GPIO, or specific packs.
 * Display modules subscribe to these generic lifecycle events (`tool:*`, `agent:*`,
 * `status:update`, `system:error`) instead of coupling display states into the Kernel.
 */

export type EdgeEvents = {
  'tool:start': { callId: string; toolName: string; label: string };
  'tool:progress': { callId: string; toolName: string; label: string; message?: string };
  'tool:end': { callId: string; toolName: string; ok: boolean; durationMs: number };
  'status:update': { key: string; value: string; meta?: Record<string, unknown> };
  'agent:activity': { source: string; active: boolean; label?: string };
  'system:error': { scope: string; error: Error };
};
