import assert from "node:assert/strict";

// 走真实任务存储适配器和技能执行器，只在存储、文件读取边界换成内存。记录每次写，防止越权写后又改回。
export async function taskSkillFixture(sessionId) {
  const { agentTaskScopeKey, createStorageAgentTaskPort } = await import("../../src-next/features/agent/agentTaskStore.ts");
  const { MemoryStorage } = await import("../../src-next/core/storage/index.ts");
  const key = agentTaskScopeKey(sessionId);
  const tasks = ["A", "B"].map(id => ({ id, subject: id, description: "", createdAt: 1, updatedAt: 1, status: "pending" }));
  const storage = new MemoryStorage({ [key]: JSON.stringify({ version: 1, tasks }) });
  const port = createStorageAgentTaskPort(() => storage);
  const reads = [], writes = [];
  return {
    sessionId, reads, writes, saved: () => JSON.parse(storage.getItem(key)),
    agentTasks: {
      read: port.read,
      write(k, value) { writes.push(k); port.write(k, value); },
    },
    async invoke(command) {
      if (command === "skills_dir") return "/mem/skills";
      if (command === "read_dir") return [{ name: "docx" }];
      if (command === "read_text_file") { reads.push(command); return "正文[$ARGUMENTS]"; }
      return { enabled: false };
    },
  };
}

// 同一批既有成功也有拒绝：按原始序列逐号比较，不能用 Map 吞掉重号或只检查最后一个结果。
export function assertWireReceipts(prepared, batch, receipts) {
  // 本地证据保留业务码；发送副本必须让网关能将失败和拒绝译成 is_error。
  const replies = receipts.map(r => {
    if (r.ok) return [r.operationId, r.content];
    const marker = r.status === "denied" ? "[DENIED]" : r.status === "cancelled" ? "[interrupted]" : "[ERROR]";
    return [r.operationId, `${marker} ${r.content}`];
  });
  assert.deepEqual(receipts.map(r => r.operationId), batch.map(([id]) => id));
  for (const [wire, body] of Object.entries(prepared)) {
    const messages = body.input ?? body.messages;
    const responses = wire === "responses" || wire === "translatedResponses";
    const blocks = messages.flatMap(m => Array.isArray(m.content) ? m.content : []);
    const calls = wire === "chat" ? messages.flatMap(m => m.tool_calls ?? []).map(c => [c.id, c.function.name, JSON.parse(c.function.arguments)])
      : responses ? messages.filter(m => m.type === "function_call").map(c => [c.call_id, c.name, JSON.parse(c.arguments)])
      : blocks.filter(b => b.type === "tool_use").map(b => [b.id, b.name, b.input]);
    const outputs = wire === "chat" ? messages.filter(m => m.role === "tool").map(m => [m.tool_call_id, m.content])
      : responses ? messages.filter(m => m.type === "function_call_output").map(m => [m.call_id, m.output])
      : blocks.filter(b => b.type === "tool_result").map(b => [b.tool_use_id, b.content]);
    assert.deepEqual(calls, batch, wire);
    assert.deepEqual(outputs, replies, wire);
  }
}
