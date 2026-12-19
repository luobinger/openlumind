#!/usr/bin/env node
// 可复算的 Next ↔ 92 工具目录契约对照报告（P0-3）。
//
// 用法：
//   node scripts/tool-contract-report.mjs          # 人读表格
//   node scripts/tool-contract-report.mjs --json   # JSON（供留档/复核）
//
// 读 product/server/prompts/tools_01431.json，与 src-next/.../toolContract.ts 的
// 生产能力登记表逐项对照，按完整 / 部分 / 缺失分列；同时打印三种网关模式下实际
// 会通过 x-ide-tools 下发的静态工具名，避免把「目录 92 条」误当成「已下发 92 项」。
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const {
  advertisedStaticToolNames,
  buildToolContractReport,
  buildToolRequestPlan,
} = await import("../src-next/features/agent/toolContract.ts");

const HERE = dirname(fileURLToPath(import.meta.url));
const CATALOG_PATH = resolve(HERE, "../../server/prompts/tools_01431.json");
const catalog = JSON.parse(readFileSync(CATALOG_PATH, "utf8"));
const names = (Array.isArray(catalog) ? catalog : [])
  .map((entry) => (entry && entry.function ? entry.function.name : entry && entry.name))
  .filter((name) => typeof name === "string");

const report = buildToolContractReport(names);
// Ask 模式映射网关 chat；分别列出「无交互宿主」与「有真实交互宿主」两套静态下发口径，
// 避免把无宿主时的 Agent 列表当成真机能力，也避免把有宿主的 Agent 列表说成所有模式都下发。
const buildPlans = (interactiveQuestionHost) => {
  const agent = buildToolRequestPlan({ gatewayMode: "agent", interactiveQuestionHost });
  const plan = buildToolRequestPlan({ gatewayMode: "plan", interactiveQuestionHost });
  const ask = buildToolRequestPlan({ gatewayMode: "chat", interactiveQuestionHost });
  return { agent, plan, ask, chat: ask };
};
const plans = buildPlans(false);
const hostPlans = buildPlans(true);
const askUserAdvertised = (set) => ({
  agent: set.agent.staticTools.includes("ask_user"),
  plan: set.plan.staticTools.includes("ask_user"),
  ask: set.ask.staticTools.includes("ask_user"),
});
const summary = {
  catalogPath: CATALOG_PATH,
  catalogCount: report.catalogCount,
  completeCount: report.complete.length,
  partialCount: report.partial.length,
  missingCount: report.missing.length,
  duplicates: report.duplicates,
  declaredNotInCatalog: report.declaredNotInCatalog,
  complete: report.complete,
  partial: report.partial,
  missing: report.missing,
  rows: report.rows,
  advertised: {
    interactiveQuestionHost: false,
    agent: plans.agent.staticTools,
    plan: plans.plan.staticTools,
    chat: plans.chat.staticTools,
    ask: plans.ask.staticTools,
    loadable: plans.agent.loadableTools,
    askUser: askUserAdvertised(plans),
  },
  advertisedWithInteractiveHost: {
    interactiveQuestionHost: true,
    agent: hostPlans.agent.staticTools,
    plan: hostPlans.plan.staticTools,
    chat: hostPlans.chat.staticTools,
    ask: hostPlans.ask.staticTools,
    loadable: hostPlans.agent.loadableTools,
    askUser: askUserAdvertised(hostPlans),
  },
  advertisementNote: "以上是前端请求组装口径（x-ide-tools / body.tools），按 interactiveQuestionHost 与 Agent/Plan/Ask 分列；不代表真实桌面端或真实模型链路已验收。",
};

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(summary, null, 2));
} else {
  console.log(`目录：${CATALOG_PATH}`);
  console.log(`目录条目：${report.catalogCount}`);
  console.log(`完整 ${report.complete.length} / 部分 ${report.partial.length} / 缺失 ${report.missing.length}`);
  if (report.duplicates.length) console.log(`重复条目：${report.duplicates.join(", ")}`);
  if (report.declaredNotInCatalog.length) {
    console.log(`已声明但不在目录：${report.declaredNotInCatalog.join(", ")}`);
  }
  console.log(`\n[完整] ${report.complete.length}: ${report.complete.join(", ")}`);
  console.log(`\n[部分] ${report.partial.length}:`);
  for (const row of report.rows.filter((item) => item.status === "partial")) {
    const actions = row.actions.length ? ` actions=${row.actions.join("/")}` : "";
    console.log(`  - ${row.name}${actions}: ${row.gaps.join("；")}`);
  }
  console.log(`\n[缺失] ${report.missing.length}: ${report.missing.join(", ")}`);
  console.log("\n请求静态下发（x-ide-tools；静态口径，不是真机验收）：");
  for (const [label, set] of [
    ["interactiveQuestionHost=false（无真实交互宿主）", summary.advertised],
    ["interactiveQuestionHost=true（真实交互宿主已接入）", summary.advertisedWithInteractiveHost],
  ]) {
    console.log(`  ${label}:`);
    console.log(`    Agent (${set.agent.length}): ${set.agent.join(",")}`);
    console.log(`    Plan  (${set.plan.length}): ${set.plan.join(",")}`);
    console.log(`    Ask   (${set.ask.length}): ${set.ask.length ? set.ask.join(",") : "(empty → 显式空头)"}`);
    console.log(`    ask_user 下发: Agent=${set.askUser.agent} Plan=${set.askUser.plan} Ask=${set.askUser.ask}`);
    console.log(`    loadable: ${set.loadable.length ? set.loadable.join(",") : "(none)"}`);
  }
}

if (report.duplicates.length > 0 || report.declaredNotInCatalog.length > 0) {
  process.exit(1);
}
