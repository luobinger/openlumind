/** A.blocks 包含 B 即 A 阻塞 B。反向索引按任务顺序重建，永远不单独持久化。 */
interface TaskNode {
  readonly id: string;
  readonly status: string;
  readonly blocks: readonly string[];
}

export interface DependencyPatch {
  readonly addBlocks?: readonly string[];
  readonly addBlockedBy?: readonly string[];
}

export function projectDependencies<T extends TaskNode>(
  tasks: readonly T[],
  invalid: (message: string) => Error,
): (T & { readonly blockedBy: readonly string[] })[] {
  const byId = new Map(tasks.map(task => [task.id, task]));
  const incoming = new Map(tasks.map(task => [task.id, new Array<string>()]));
  for (const task of tasks) {
    if (new Set(task.blocks).size !== task.blocks.length) throw invalid("重复的依赖关系");
    for (const target of task.blocks) {
      const other = byId.get(target);
      if (!other || task.status === "deleted" || other.status === "deleted") {
        throw invalid("依赖引用了不存在或已删除的任务");
      }
      incoming.get(target)!.push(task.id);
    }
  }

  // 在合并两个方向后一次判环。两批边分别无环时，合起来仍可能闭环。
  // 用入度队列避免长依赖链递归溢出，不据此排序任务或改变状态。
  const degree = new Map(tasks.map(task => [task.id, incoming.get(task.id)!.length]));
  const queue = tasks.filter(task => degree.get(task.id) === 0);
  for (const task of queue) {
    for (const target of task.blocks) {
      const remaining = degree.get(target)! - 1;
      degree.set(target, remaining);
      if (remaining === 0) queue.push(byId.get(target)!);
    }
  }
  if (queue.length !== tasks.length) throw invalid("任务依赖不能形成循环");
  return tasks.map(task => ({ ...task, blockedBy: incoming.get(task.id)! }));
}

export function patchDependencies<T extends TaskNode & { readonly updatedAt: number }>(
  tasks: readonly T[],
  previous: T,
  next: T,
  patch: DependencyPatch,
  invalid: (message: string) => Error,
) {
  const { id, updatedAt } = next;
  const outgoing = new Set(patch.addBlocks);
  const incoming = new Set(patch.addBlockedBy);
  const deleting = next.status === "deleted";
  if (outgoing.size || incoming.size) {
    if (deleting || previous.status === "deleted") throw invalid("已删除任务不能添加依赖，请先单独恢复");
    const active = new Set(tasks.filter(task => task.status !== "deleted").map(task => task.id));
    for (const related of [...incoming, ...outgoing]) {
      if (related === id) throw invalid("任务不能依赖自身");
      if (!active.has(related)) throw invalid("请只引用当前会话中存在且未删除的任务 ID");
    }
  }

  // 删除只解除与该任务相接的边。恢复状态时不隐式恢复旧关系。
  const targets = new Set(previous.blocks);
  const candidate = tasks.map(task => {
    if (task.id === id) {
      return { ...next, blocks: deleting ? [] : [...new Set([...previous.blocks, ...outgoing])] };
    }
    const sourceChanged = deleting ? task.blocks.includes(id) : incoming.has(task.id) && !task.blocks.includes(id);
    const targetChanged = deleting ? targets.has(task.id) : outgoing.has(task.id) && !targets.has(task.id);
    if (!sourceChanged && !targetChanged) return task;
    let blocks = task.blocks;
    if (sourceChanged) blocks = deleting ? blocks.filter(target => target !== id) : [...blocks, id];
    return { ...task, blocks, updatedAt };
  });
  return projectDependencies(candidate, invalid);
}
