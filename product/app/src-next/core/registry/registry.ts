/**
 * 轻量级微内核贡献点注册表，支持重复 ID 校验、优先级排序、热卸载与 React useSyncExternalStore 稳定快照订阅。
 * 依赖边界：属于 core 层，仅可依赖 shared；禁止依赖 features / app / workers。
 */

import { toDisposable, type Disposable } from "../../shared/disposable";

export interface ContributionItem {
  id: string;
  order?: number;
}

interface RegistryEntry<T extends ContributionItem> {
  item: T;
  seq: number;
}

export class ContributionRegistry<T extends ContributionItem> implements Disposable {
  private readonly entries = new Map<string, RegistryEntry<T>>();
  private readonly changeListeners = new Set<() => void>();
  private snapshot: readonly T[] = Object.freeze([]);
  private nextSeq = 0;

  get size(): number {
    return this.entries.size;
  }

  register(item: T): Disposable {
    if (this.entries.has(item.id)) {
      throw new Error(`Duplicate contribution id: "${item.id}"`);
    }

    const seq = this.nextSeq;
    this.nextSeq += 1;
    this.entries.set(item.id, { item, seq });
    this.rebuildSnapshot();
    this.notifyChange();

    return toDisposable(() => {
      const existing = this.entries.get(item.id);
      if (!existing || existing.seq !== seq) {
        return;
      }
      this.entries.delete(item.id);
      this.rebuildSnapshot();
      this.notifyChange();
    });
  }

  get(id: string): T | undefined {
    return this.entries.get(id)?.item;
  }

  has(id: string): boolean {
    return this.entries.has(id);
  }

  list(): readonly T[] {
    return this.snapshot;
  }

  readonly getSnapshot = (): readonly T[] => {
    return this.snapshot;
  };

  readonly onDidChange = (listener: () => void): Disposable => {
    this.changeListeners.add(listener);
    return toDisposable(() => {
      this.changeListeners.delete(listener);
    });
  };

  dispose(): void {
    if (this.entries.size > 0) {
      this.entries.clear();
      this.rebuildSnapshot();
      this.notifyChange();
    }
    this.changeListeners.clear();
  }

  private rebuildSnapshot(): void {
    const ordered = Array.from(this.entries.values())
      .sort((a, b) => {
        const orderDiff = (a.item.order ?? 0) - (b.item.order ?? 0);
        return orderDiff !== 0 ? orderDiff : a.seq - b.seq;
      })
      .map((entry) => entry.item);

    this.snapshot = Object.freeze(ordered);
  }

  private notifyChange(): void {
    if (this.changeListeners.size === 0) {
      return;
    }
    for (const listener of Array.from(this.changeListeners)) {
      listener();
    }
  }
}
