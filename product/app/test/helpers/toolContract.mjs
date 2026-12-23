import assert from "node:assert/strict";

// 计数不能分散在各专项里，也不能从生产登记表推算期望值：同数换项会掩盖能力倒退。
export function assertToolContractBreakdown(report) {
  assert.equal(report.catalogCount, 92);
  assert.equal(report.complete.length, 18);
  assert.equal(report.partial.length, 18);
  assert.equal(report.missing.length, 56);
  assert.deepEqual([...report.complete].sort(), [
    "advisor", "edit_file", "enter_plan_mode", "exit_plan_mode", "find_files", "git", "load_guide", "machine",
    "multi_edit", "probe_env", "read_skill", "save_skill", "task_get", "task_list", "task_update", "web_search", "worktree", "write_file",
  ]);
  assert.deepEqual([...report.partial].sort(), [
    "ask_user", "bash", "browser", "download_file", "fs", "knowledge_search", "list_dir", "lsp", "mcp_server",
    "pwsh", "read_file", "run_subagent", "search", "search_tools", "task_create", "terminal", "update_plan", "web_fetch",
  ]);
}
