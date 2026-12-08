/**
 * Generic, zero-dependency, strictly typed Event Bus designed for 24/7
 * low-power edge runtimes.
 *
 * Key invariants:
 * - Zero dependencies, zero per-emit array allocations (iterates Set directly).
 * - Every subscription returns an explicit `Unsubscribe` disposer to prevent
 *   listener leaks on long-running devices.
 * - Both synchronous throws and async rejections from any listener are isolated
 *   so one faulty subscriber (e.g., WebSocket simulator) never breaks siblings
 *   (e.g., messaging channel or Display FSM).
 */

export type EventListener<Payload> = (payload: Payload) => void | Promise<void>;
export type Unsubscribe = () => void;

export interface EventBusOptions<Events extends Record<string, unknown>> {
  onListenerError?: (event: keyof Events, error: unknown) => void;
}

export class TypedEventBus<Events extends Record<string, unknown>> {
  private readonly listeners = new Map<keyof Events, Set<EventListener<unknown>>>();
  private readonly onListenerError: (event: keyof Events, error: unknown) => void;

  constructor(options: EventBusOptions<Events> = {}) {
    this.onListenerError =
      options.onListenerError ??
      ((event, error) => {
        console.error(`[EventBus] Listener failed for "${String(event)}":`, error);
      });
  }

  on<K extends keyof Events>(event: K, listener: EventListener<Events[K]>): Unsubscribe {
    let bucket = this.listeners.get(event);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(event, bucket);
    }
    const wrapped = listener as EventListener<unknown>;
    bucket.add(wrapped);

    return () => {
      bucket.delete(wrapped);
      if (bucket.size === 0) {
        this.listeners.delete(event);
      }
    };
  }

  once<K extends keyof Events>(event: K, listener: EventListener<Events[K]>): Unsubscribe {
    let off: Unsubscribe = () => {};
    off = this.on(event, (payload) => {
      // Unsubscribe before invoking so re-entrant emits cannot fire twice.
      off();
      return listener(payload);
    });
    return off;
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const bucket = this.listeners.get(event);
    if (!bucket) return;

    for (const listener of bucket) {
      try {
        const result = listener(payload);
        if (result && typeof (result as PromiseLike<void>).then === 'function') {
          void Promise.resolve(result).catch((error) => {
            this.onListenerError(event, error);
          });
        }
      } catch (error) {
        this.onListenerError(event, error);
      }
    }
  }

  listenerCount<K extends keyof Events>(event: K): number {
    return this.listeners.get(event)?.size ?? 0;
  }

  clear(): void {
    this.listeners.clear();
  }
}
