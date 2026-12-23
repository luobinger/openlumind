/**
 * 强类型应用事件总线，提供跨 features/* 零耦合通信与监听异常隔离。
 * 依赖边界：属于 core 层，仅可依赖 shared；禁止依赖 features / app / workers。
 */

import { toDisposable, type Disposable } from "../../shared/disposable";

export type EventHandler<Payload> = (payload: Payload) => void;

export interface TypedEventBusOptions<Events extends Record<string, unknown>> {
  onError?: (error: unknown, event: keyof Events) => void;
}

/**
 * 跨模块强类型事件契约骨架，供 features/* 之间零耦合通信。
 */
export type AppEventMap = {
  "mode:changed": { mode: "ide" | "desktop" | "game" | string; previousMode?: string };
  "session:selected": { sessionId: string | null };
  "theme:changed": { theme: "light" | "dark" | "system"; palette?: string };
  "material:synced": { material: boolean; reduceTransparency: boolean };
  "gateway:authError": { status: number; message?: string; source?: string };
  "panel:toggle": { panelId: string; visible?: boolean };
  "agent:tool": {
    tool: string;
    phase: "start" | "end";
    paths: readonly string[];
    terminal: boolean;
  };
};

export class TypedEventBus<Events extends Record<string, unknown> = AppEventMap>
  implements Disposable
{
  private readonly listeners = new Map<keyof Events, Set<EventHandler<never>>>();
  private readonly onError?: (error: unknown, event: keyof Events) => void;
  private disposed = false;

  constructor(options?: TypedEventBusOptions<Events>) {
    this.onError = options?.onError;
  }

  on<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): Disposable {
    if (this.disposed) {
      return toDisposable(() => {});
    }

    let bucket = this.listeners.get(event);
    if (!bucket) {
      bucket = new Set<EventHandler<never>>();
      this.listeners.set(event, bucket);
    }

    const erased = handler as EventHandler<never>;
    bucket.add(erased);

    return toDisposable(() => {
      const current = this.listeners.get(event);
      if (!current) {
        return;
      }
      current.delete(erased);
      if (current.size === 0) {
        this.listeners.delete(event);
      }
    });
  }

  once<K extends keyof Events>(event: K, handler: EventHandler<Events[K]>): Disposable {
    if (this.disposed) {
      return toDisposable(() => {});
    }

    let subscription: Disposable | undefined;
    const wrapper: EventHandler<Events[K]> = (payload) => {
      subscription?.dispose();
      handler(payload);
    };
    subscription = this.on(event, wrapper);
    return subscription;
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    if (this.disposed) {
      return;
    }

    const bucket = this.listeners.get(event);
    if (!bucket || bucket.size === 0) {
      return;
    }

    const snapshot = Array.from(bucket) as Array<EventHandler<Events[K]>>;
    for (const handler of snapshot) {
      try {
        handler(payload);
      } catch (err) {
        this.onError?.(err, event);
      }
    }
  }

  listenerCount(event?: keyof Events): number {
    if (event !== undefined) {
      return this.listeners.get(event)?.size ?? 0;
    }
    let total = 0;
    for (const bucket of this.listeners.values()) {
      total += bucket.size;
    }
    return total;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.listeners.clear();
  }
}

export function createAppEventBus(
  options?: TypedEventBusOptions<AppEventMap>,
): TypedEventBus<AppEventMap> {
  return new TypedEventBus<AppEventMap>(options);
}
