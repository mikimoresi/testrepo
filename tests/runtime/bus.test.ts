import { describe, expect, it, vi } from 'vitest';
import { TypedEventBus } from '../../src/runtime/bus.js';
import type { EdgeEvents } from '../../src/runtime/events.js';

describe('TypedEventBus', () => {
  it('delivers strongly typed payloads to subscribed listeners', () => {
    const bus = new TypedEventBus<EdgeEvents>();
    const received: string[] = [];

    bus.on('status:update', ({ key, value }) => {
      received.push(`${key}=${value}`);
    });

    bus.emit('status:update', { key: 'power', value: 'BOOTING' });
    bus.emit('status:update', { key: 'power', value: 'READY' });

    expect(received).toEqual(['power=BOOTING', 'power=READY']);
  });

  it('returns an unsubscribe disposer that removes only that listener', () => {
    const bus = new TypedEventBus<EdgeEvents>();
    const a = vi.fn();
    const b = vi.fn();

    const offA = bus.on('agent:activity', a);
    bus.on('agent:activity', b);

    expect(bus.listenerCount('agent:activity')).toBe(2);
    offA();
    expect(bus.listenerCount('agent:activity')).toBe(1);

    bus.emit('agent:activity', { source: 'channel', active: true });
    expect(a).not.toHaveBeenCalled();
    expect(b).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledWith({ source: 'channel', active: true });
  });

  it('supports once() and auto-unsubscribes after first event', () => {
    const bus = new TypedEventBus<EdgeEvents>();
    const handler = vi.fn();

    bus.once('status:update', handler);
    bus.emit('status:update', { key: 'cron', value: 'tick' });
    bus.emit('status:update', { key: 'cron', value: 'second' });

    expect(handler).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith({ key: 'cron', value: 'tick' });
    expect(bus.listenerCount('status:update')).toBe(0);
  });

  it('isolates synchronous and async listener errors so sibling listeners still run', async () => {
    const errors: Array<{ event: string; err: unknown }> = [];
    const bus = new TypedEventBus<EdgeEvents>({
      onListenerError: (event, err) => errors.push({ event: String(event), err }),
    });

    const healthy = vi.fn();

    bus.on('tool:start', () => {
      throw new Error('sync boom');
    });
    bus.on('tool:start', async () => {
      throw new Error('async boom');
    });
    bus.on('tool:start', healthy);

    bus.emit('tool:start', { callId: 'c1', toolName: 'power_on_server', label: 'POWER ON' });

    await Promise.resolve();

    expect(healthy).toHaveBeenCalledOnce();
    expect(errors).toHaveLength(2);
    expect(errors[0]?.event).toBe('tool:start');
    expect((errors[0]?.err as Error).message).toBe('sync boom');
    expect((errors[1]?.err as Error).message).toBe('async boom');
  });

  it('removes all listeners cleanly on clear()', () => {
    const bus = new TypedEventBus<EdgeEvents>();
    bus.on('agent:activity', () => {});
    bus.on('status:update', () => {});

    bus.clear();

    expect(bus.listenerCount('agent:activity')).toBe(0);
    expect(bus.listenerCount('status:update')).toBe(0);
  });
});
