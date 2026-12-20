import assert from "node:assert/strict";

// 计数不能分散在各专项里，也不能从生产登记表推算期望值：同数换项会掩盖能力倒退。
export function assertToolContractBreakdown(report) {
  assert.equal(report.catalogCount, 92);
  assert.equal(report.complete.length, 14);
  assert.equal(report.partial.length, 19);
  assert.equal(report.missing.length, 59);
  assert.deepEqual([...report.partial].sort(), [
    "ask_user", "bash", "browser", "fs", "git", "knowledge_search", "list_dir", "lsp", "mcp_server",
    "pwsh", "read_file", "run_subagent", "search", "search_tools", "task_create", "task_update",
    "terminal", "update_plan", "web_fetch",
  ]);
  assert.deepEqual([...report.complete].sort(), [
    "advisor", "edit_file", "enter_plan_mode", "exit_plan_mode", "find_files", "load_guide", "machine",
    "multi_edit", "read_skill", "save_skill", "task_get", "task_list", "web_search", "write_file",
  ]);
}
