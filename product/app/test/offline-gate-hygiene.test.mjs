// 离线门禁与退役旧 dist 链的接线守卫（审核 P1-3 / P2-8 / P2-9 / C2 复核整改 C3）。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(APP_ROOT, "../..");
const PRODUCT_ROOT = join(REPO_ROOT, "product");
const OFFLINE_SCRIPT = join(PRODUCT_ROOT, "recon", "run_offline.sh");

function writeFixture(root, relPath, content = "print('1/1 passed')\n") {
  const abs = join(root, relPath);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
}

function parseIncluded(stdout) {
  const lines = stdout.split(/\r?\n/);
  const start = lines.findIndex((line) => line.trim() === "included:");
  const end = lines.findIndex(
    (line, index) => index > start && line.startsWith("excluded (need a live service):"),
  );
  assert.ok(start >= 0 && end > start, `malformed --list output:\n${stdout}`);
  return lines
    .slice(start + 1, end)
    .map((line) => line.trim())
    .filter(Boolean);
}

function runList(root, script = OFFLINE_SCRIPT) {
  const res = spawnSync("bash", [script, "--list"], { cwd: root, encoding: "utf8" });
  assert.equal(res.status, 0, `--list failed:\n${res.stdout}\n${res.stderr}`);
  return parseIncluded(res.stdout);
}

function createSelectionFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "ol-offline-gate-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "recon"), { recursive: true });
  copyFileSync(OFFLINE_SCRIPT, join(root, "recon", "run_offline.sh"));
  for (const rel of [
    "recon/misc2/test_ok.py",
    "recon/contracts/test_contract.py",
    "recon/dist2/test_legacy.py",
    "recon/bootstrap2/test_bootstrap.py",
    "recon/brand2/test_brand.py",
    "recon/stringtab2/test_decode.py",
    "recon/endpoints2/test_audit.py",
    "recon/cloudbaseline/test_archived.py",
    "local_brain_gateway/test_lc1.py",
    "local_brain_gateway/test_brain.py",
    "local_brain_gateway/test_openai_responses.py",
    "openlumind_browser/test_native_host.py",
    "release/frontend/test_legacy.py",
    "release/managed_bootstrap/test_legacy.py",
  ]) {
    writeFixture(root, rel);
  }
  writeFixture(root, "recon/browser_ext/mock_harness.mjs", "console.log('1/1 passed');\n");
  // 隔离夹具里的假 venv 入口：只用于验证 run_offline 两种 dist 状态逐项执行一致。
  const pythonShim = join(root, "local_brain_gateway", ".venv", "bin", "python");
  writeFixture(root, "local_brain_gateway/.venv/bin/python", '#!/bin/sh\nexec python3 "$@"\n');
  chmodSync(pythonShim, 0o755);
  return root;
}

test("run_offline.sh selects and executes the same pure-source suite with or without a stale legacy app/dist", (t) => {
  const probe = spawnSync("bash", ["-c", "exit 0"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    t.skip("bash is not available");
    return;
  }
  const root = createSelectionFixture(t);
  const fixtureScript = join(root, "recon", "run_offline.sh");

  const withoutDist = runList(root, fixtureScript);
  assert.ok(withoutDist.includes("recon/misc2/test_ok.py"));
  assert.ok(withoutDist.includes("recon/contracts/test_contract.py"));
  assert.ok(withoutDist.includes("local_brain_gateway/test_lc1.py"));
  assert.ok(withoutDist.includes("openlumind_browser/test_native_host.py"));
  for (const legacy of [
    "recon/dist2/test_legacy.py",
    "recon/bootstrap2/test_bootstrap.py",
    "recon/brand2/test_brand.py",
    "recon/stringtab2/test_decode.py",
    "recon/endpoints2/test_audit.py",
    "recon/cloudbaseline/test_archived.py",
    "release/frontend/test_legacy.py",
    "release/managed_bootstrap/test_legacy.py",
  ]) {
    assert.ok(!withoutDist.includes(legacy), `legacy test must stay excluded: ${legacy}`);
  }

  // 防缩水下限不得低于纯源码干净基线（1072 组合断言 / 104 文件）。
  const scriptText = readFileSync(OFFLINE_SCRIPT, "utf8");
  const filesFloor = scriptText.match(/^DEFAULT_MIN_FILES=(\d+)$/m);
  const combinedFloor = scriptText.match(/^DEFAULT_MIN_COMBINED=(\d+)$/m);
  assert.ok(filesFloor && combinedFloor, "run_offline.sh lost its default floors");
  assert.ok(Number(filesFloor[1]) >= 104, `file floor lowered: ${filesFloor[1]}`);
  assert.ok(Number(combinedFloor[1]) >= 1072, `assertion floor lowered: ${combinedFloor[1]}`);

  // 两种 dist 情况真实执行逐项比对：不只看 --list，还比较每个文件的 verdict 与汇总。
  const pythonProbe = spawnSync("python3", ["-c", "pass"], { encoding: "utf8" });
  let cleanNoDist = null;
  const runOffline = (script) => {
    const res = spawnSync("bash", [script], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, OPENLUMIND_OFFLINE_MIN_FILES: "1", OPENLUMIND_OFFLINE_MIN_ASSERTIONS: "1" },
    });
    assert.equal(res.status, 0, `fixture offline run failed:\n${res.stdout}\n${res.stderr}`);
    return res.stdout.split(/\r?\n/).filter((line) => !line.startsWith("[offline] INFO:"));
  };
  if (!pythonProbe.error && pythonProbe.status === 0) {
    cleanNoDist = runOffline(fixtureScript);
    assert.ok(cleanNoDist.some((line) => line.startsWith("recon/misc2/test_ok.py") && line.endsWith("1/1 passed")));
    assert.ok(cleanNoDist.some((line) => line.startsWith("recon/browser_ext/mock_harness.mjs")));
  }

  // 残留旧 dist（开发机常见）不得重新选中已退役的 dist 批次或 release/*/test_*.py。
  mkdirSync(join(root, "app", "dist", "assets"), { recursive: true });
  writeFileSync(join(root, "app", "dist", "assets", "main-CGE5mEQB.js"), "// stale legacy bundle\n");
  const withDist = runList(root, fixtureScript);
  assert.deepEqual(withDist, withoutDist, "stale app/dist changed the offline file set");
  if (cleanNoDist) {
    const cleanWithDist = runOffline(fixtureScript);
    assert.deepEqual(cleanWithDist, cleanNoDist, "stale app/dist changed item-by-item offline verdicts");
  }

  // 反证：把 EXCLUDE_DIRS 里的 dist2 去掉，夹具测试必须看到 legacy 测试重新入选。
  const mutatedScript = join(root, "recon", "run_offline_mutated.sh");
  const mutatedText = scriptText.replace(/^EXCLUDE_DIRS="([^"]*)"/m, (line, list) =>
    `EXCLUDE_DIRS="${list.replace(/\bdist2\s+/, "")}"`);
  assert.notEqual(mutatedText, scriptText);
  writeFileSync(mutatedScript, mutatedText, "utf8");
  const mutatedIncluded = runList(root, mutatedScript);
  assert.ok(mutatedIncluded.includes("recon/dist2/test_legacy.py"), "mutation removing dist2 exclusion survived");
});

// 源码文本断言先剥注释：注释常逐字引用被修掉的旧路径，不剥会让“不得出现”的断言失真。
// 注意保留 Python 三引号字符串：活动测试把 JS 探针嵌在三引号里，里面的归档引用同样要抓。
function stripComments(text, kind) {
  if (kind === "py" || kind === "sh") {
    return text.replace(/(^|[^\\])#[^\n]*/g, "$1");
  }
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1");
}

// 活动链（run_offline.sh --list 实际选中的文件 + node 测试 + runner 自身）不得执行归档补丁/旧 dist。
const FORBIDDEN_ARCHIVE_RULES = [
  {
    name: "archived-legacy-patch-path",
    re: /legacy-frontend-patch|legacy-source-release|frontend-baseline\.zip/i,
  },
  {
    name: "archived-patch-or-script-name",
    re: /\b(?:patch_browser_wave3|patch_context_wave3|patch_security_gates|patch_dist_wiring|patch_voice_style|patch_brand_table|ol_model_dialog|ol_context_wave3|ol_model_store|ol_model_discovery|ol_agentbar|ol_bootstrap)\b/,
  },
  {
    name: "archived-executable-path",
    re: /design[\\/]+archive[\\/]+[^\s"'`)]*\.(?:py|js|mjs|cjs|zip|sh)\b/i,
  },
  {
    name: "retired-dist-assets",
    re: /app[\\/]+dist[\\/]+assets|app[\\/]+dist['"`]/i,
  },
  {
    name: "data-url-script-rewrite",
    re: /data:text\/javascript/i,
  },
];

function findArchiveExecutionViolations(entries) {
  const violations = [];
  for (const { rel, text } of entries) {
    const kind = rel.endsWith(".py") ? "py" : rel.endsWith(".sh") ? "sh" : "js";
    const code = stripComments(text, kind);
    for (const rule of FORBIDDEN_ARCHIVE_RULES) {
      const match = rule.re.exec(code);
      if (match) violations.push(`${rel}: ${rule.name}: ${match[0]}`);
    }
  }
  return violations;
}

function loadActiveOfflineChain() {
  const included = runList(REPO_ROOT);
  const entries = included.map((rel) => ({
    rel,
    text: readFileSync(join(PRODUCT_ROOT, rel), "utf8"),
  }));
  entries.push({
    rel: "recon/run_offline.sh",
    text: readFileSync(OFFLINE_SCRIPT, "utf8"),
  });
  entries.push({
    rel: "recon/browser_ext/mock_harness.mjs",
    text: readFileSync(join(PRODUCT_ROOT, "recon", "browser_ext", "mock_harness.mjs"), "utf8"),
  });
  // 扫描口径是 run_offline.sh --list 动态选中的全部 Python 文件 + node mock_harness + runner 自身。
  // 未纳入本守卫的已知边界（交接负责人）：test_runtime.py 内部串跑的历史 node 套件
  // wave2-health / wave3-context-host / agent-runtime-evidence / bridge.mjs / test_flags.cjs
  // 仍读归档脚本，且其中多项在 Next 尚无等价实现，按“保留现有保护不伪造”原则未改写成假等价。
  return { included, entries };
}

test("active offline chain does not execute archived legacy patch modules or the retired dist", () => {
  const read = (rel) => readFileSync(join(REPO_ROOT, rel), "utf8");
  const code = (rel, kind) => stripComments(read(rel), kind);
  const { included, entries } = loadActiveOfflineChain();
  assert.ok(included.length >= 100, `unexpectedly small offline chain: ${included.length}`);
  for (const expected of [
    "recon/agent_runtime/test_runtime.py",
    "recon/contracts/test_cross_layer_contracts.py",
    "recon/wave3_browser/test_cookie_tool.py",
    "recon/wave3_integration/test_patch_composition.py",
  ]) {
    assert.ok(included.includes(expected), `active offline chain lost ${expected}`);
  }
  assert.deepEqual(
    findArchiveExecutionViolations(entries),
    [],
    "active offline chain still executes archived patch code or the retired dist",
  );

  // 连接断言：活动用例必须真的指向受维护的实现（防“文件还在但什么都不测”）。
  const runtime = code("product/recon/agent_runtime/test_runtime.py", "py");
  assert.match(runtime, /recon\/agent_runtime\/rollback\.mjs/);
  assert.match(runtime, /recon\/agent_runtime\/rounds\.mjs/);
  const rounds = code("product/recon/agent_runtime/rounds.mjs", "js");
  assert.match(rounds, /release\/frontend\/agent\/runtime\.js/);
  assert.match(rounds, /release\/frontend\/agent\/journal\.js/);
  const rollback = code("product/recon/agent_runtime/rollback.mjs", "js");
  assert.match(rollback, /src-next\/features\/agent/);
  assert.match(rollback, /createEvidenceLedger/);
  assert.match(rollback, /runToolLoop/);
  assert.match(code("product/recon/wave3_browser/test_cookie_tool.py", "py"), /src-next\/features\/browser/);
  assert.match(
    code("product/recon/wave3_integration/test_patch_composition.py", "py"),
    /src-next\/features\/context/,
  );
  assert.match(code("product/recon/contracts/test_cross_layer_contracts.py", "py"), /src-next\/features\/models/);

  const waveRun = code("product/recon/wave3_browser/run.py", "py");
  assert.doesNotMatch(waveRun, /commands\.append\(\s*\[sys\.executable,\s*['"][^'"]*(?:patch|archive)/i);
  const waveCompose = code("product/recon/wave3_browser/check_composition.py", "py");
  assert.doesNotMatch(waveCompose, /importlib|spec_from_file_location|exec_module|subprocess/);
});

test("archive execution guard covers arbitrary selected files and is mutation-sensitive", () => {
  const sampleRel = "product/recon/contracts/test_cross_layer_contracts.py";
  const original = readFileSync(join(REPO_ROOT, sampleRel), "utf8");
  const base = [{ rel: "recon/contracts/test_cross_layer_contracts.py", text: original }];
  assert.deepEqual(findArchiveExecutionViolations(base), []);

  const mutations = {
    "archived legacy patch path": "PATCH = ROOT / 'design/archive/legacy-frontend-patch/patches/patch_browser_wave3.py'\n",
    "archived script import": "from design.archive.legacy-frontend-patch.scripts import ol_model_dialog\n",
    "archived script file": "SRC = 'design/archive/legacy-frontend-patch/scripts/ol_context_wave3.js'\n",
    "retired dist asset": "ASSET = 'product/app/dist/assets/main-CGE5mEQB.js'\n",
    "data url rewrite": "const src = 'data:text/javascript;base64,AAAA';\n",
  };
  for (const [name, injected] of Object.entries(mutations)) {
    const violations = findArchiveExecutionViolations([{ rel: "recon/new_suite/test_archive_reader.py", text: original + "\n" + injected }]);
    assert.ok(violations.length > 0, `guard missed mutation: ${name}`);
  }

  // 注释里的历史路径不算执行；doc hygiene 检查 design/archive/README.md 也不算执行。
  const commentOnly = original + "\n# design/archive/legacy-frontend-patch/scripts/ol_model_dialog.js\n";
  assert.deepEqual(findArchiveExecutionViolations([{ rel: "recon/contracts/test_cross_layer_contracts.py", text: commentOnly }]), []);
  const docHygiene = "assertIn('design/archive/README.md', files)\nassertIn('design/archive/', rgignore)\n";
  assert.deepEqual(findArchiveExecutionViolations([{ rel: "recon/hygiene/test_doc_links.py", text: docHygiene }]), []);

  // runner 自身也不能重新执行归档补丁（注入到 shell 代码行而非注释）。
  const runnerMutation = readFileSync(OFFLINE_SCRIPT, "utf8") + "\nbash design/archive/legacy-frontend-patch/patches/patch_browser_wave3.py\n";
  assert.ok(
    findArchiveExecutionViolations([{ rel: "recon/run_offline.sh", text: runnerMutation }]).length > 0,
    "guard missed runner executing archived patch",
  );
});

test("retired wave3_browser patch-check entrypoints refuse instead of executing archived patches", (t) => {
  const probe = spawnSync("python3", ["-c", "pass"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    t.skip("python3 is not available");
    return;
  }
  const compose = spawnSync(
    "python3",
    ["-B", join(REPO_ROOT, "product", "recon", "wave3_browser", "check_composition.py")],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  assert.equal(compose.status, 2, compose.stderr);
  assert.match(compose.stderr, /retired/);

  const run = spawnSync(
    "python3",
    ["-B", join(REPO_ROOT, "product", "recon", "wave3_browser", "run.py"), "--check-dist"],
    { cwd: REPO_ROOT, encoding: "utf8" },
  );
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /retired/);
});
