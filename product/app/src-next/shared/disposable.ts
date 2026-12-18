/**
 * 统一资源生命周期托管原语（Disposable / DisposableStore / AbortScope）。
 * 依赖边界：属于 shared 基础层，不依赖 core / features / app / workers。
 */

export interface Disposable {
  dispose(): void;
}

/**
 * 将清理函数包装为幂等的 Disposable 实例。
 */
export function toDisposable(fn: () => void): Disposable {
  let disposed = false;
  return {
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      fn();
    },
  };
}

/**
 * 收集并统一托管一组 Disposable 子资源：
 * - 若 store 已释放，新加入的资源会立即被释放以防泄漏；
 * - dispose() 完全幂等，按 LIFO 逆序释放，单个异常不阻断其余资源释放并汇总为 AggregateError。
 */
export class DisposableStore implements Disposable {
  private readonly items = new Set<Disposable>();
  private disposed = false;

  get isDisposed(): boolean {
    return this.disposed;
  }

  get size(): number {
    return this.items.size;
  }

  add<T extends Disposable>(item: T): T {
    if ((item as unknown) === this) {
      return item;
    }
    if (this.disposed) {
      item.dispose();
      return item;
    }
    this.items.add(item);
    return item;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;

    const snapshot = Array.from(this.items);
    this.items.clear();

    const errors: unknown[] = [];
    for (let i = snapshot.length - 1; i >= 0; i -= 1) {
      const item = snapshot[i];
      if (!item) {
        continue;
      }
      try {
        item.dispose();
      } catch (err) {
        errors.push(err);
      }
    }

    if (errors.length > 0) {
      throw new AggregateError(errors, `DisposableStore failed to dispose ${errors.length} resource(s)`);
    }
  }
}

export interface AbortScope extends Disposable {
  readonly signal: AbortSignal;
  readonly isDisposed: boolean;
  add<T extends Disposable>(item: T): T;
  abort(reason?: unknown): void;
}

/**
 * 封装 AbortController 与 DisposableStore，供 SSE 流、Tauri 监听、fs_watch、term_attach 统一使用。
 * dispose() 时同时触发 abort() 并按 LIFO 逆序释放所有关联资源。
 */
export function createAbortScope(): AbortScope {
  const controller = new AbortController();
  const store = new DisposableStore();

  return {
    get signal() {
      return controller.signal;
    },
    get isDisposed() {
      return store.isDisposed;
    },
    add<T extends Disposable>(item: T): T {
      return store.add(item);
    },
    abort(reason?: unknown): void {
      if (!controller.signal.aborted) {
        controller.abort(reason);
      }
    },
    dispose(): void {
      if (!controller.signal.aborted) {
        controller.abort();
      }
      store.dispose();
    },
  };
}
