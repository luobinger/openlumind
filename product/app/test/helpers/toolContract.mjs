import assert from "node:assert/strict";

// 计数不能分散在各专项里，也不能从生产登记表推算期望值：同数换项会掩盖能力倒退。
export function assertToolContractBreakdown(report) {
  assert.equal(report.catalogCount, 92);
  assert.equal(report.complete.length, 23);
  assert.equal(report.partial.length, 19);
  assert.equal(report.missing.length, 50);
  assert.deepEqual([...report.complete].sort(), [
    "advisor", "create_project", "developer_community_search", "edit_file", "enter_plan_mode", "exit_plan_mode",
    "find_files", "git", "load_guide", "machine", "multi_edit", "notebook_edit", "package_search", "probe_env",
    "read_skill", "repo", "save_skill", "task_get", "task_list", "task_update", "web_search", "worktree", "write_file",
  ]);
  assert.deepEqual([...report.partial].sort(), [
    "ask_user", "bash", "browser", "download_file", "fs", "knowledge_search", "list_dir", "lookup", "lsp",
    "mcp_server", "pwsh", "read_file", "run_subagent", "search", "search_tools", "task_create", "terminal",
    "update_plan", "web_fetch",
  ]);
}
