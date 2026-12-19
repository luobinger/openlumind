// 离线门禁与退役旧 dist 链的接线守卫（审核 P1-3 / P2-8 / P2-9）。
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = resolve(APP_ROOT, "../..");
const OFFLINE_SCRIPT = join(REPO_ROOT, "product", "recon", "run_offline.sh");

function writeFixture(root, relPath, content = "print('ok')\n") {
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

test("run_offline.sh selects the same pure-source suite with or without a stale legacy app/dist", (t) => {
  const probe = spawnSync("bash", ["-c", "exit 0"], { encoding: "utf8" });
  if (probe.error || probe.status !== 0) {
    t.skip("bash is not available");
    return;
  }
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

  const runList = () => {
    const res = spawnSync("bash", [join(root, "recon", "run_offline.sh"), "--list"], {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(res.status, 0, `--list failed:\n${res.stdout}\n${res.stderr}`);
    return parseIncluded(res.stdout);
  };

  const withoutDist = runList();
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

  // 残留旧 dist（开发机常见）不得重新选中已退役的 dist 批次或 release/*/test_*.py。
  mkdirSync(join(root, "app", "dist"), { recursive: true });
  const withDist = runList();
  assert.deepEqual(withDist, withoutDist, "stale app/dist changed the offline file set");

  // 防缩水下限不得低于纯源码干净基线（1072 组合断言 / 104 文件）。
  const scriptText = readFileSync(OFFLINE_SCRIPT, "utf8");
  const filesFloor = scriptText.match(/^DEFAULT_MIN_FILES=(\d+)$/m);
  const combinedFloor = scriptText.match(/^DEFAULT_MIN_COMBINED=(\d+)$/m);
  assert.ok(filesFloor && combinedFloor, "run_offline.sh lost its default floors");
  assert.ok(Number(filesFloor[1]) >= 104, `file floor lowered: ${filesFloor[1]}`);
  assert.ok(Number(combinedFloor[1]) >= 1072, `assertion floor lowered: ${combinedFloor[1]}`);
});

test("active offline tests no longer pull in archived legacy patch modules or the retired dist", () => {
  const read = (rel) => readFileSync(join(REPO_ROOT, rel), "utf8");
  const crossLayer = read("product/recon/contracts/test_cross_layer_contracts.py");
  assert.doesNotMatch(crossLayer, /import\s+test_dist_wiring/);
  assert.doesNotMatch(crossLayer, /import\s+patch_dist_wiring/);
  assert.doesNotMatch(crossLayer, /import\s+patch_voice_style/);
  assert.doesNotMatch(crossLayer, /import\s+patch_brand_table/);
  assert.doesNotMatch(crossLayer, /sys\.path\.insert\(\s*0,\s*str\(PRODUCT\s*\/\s*"release"\s*\/\s*"frontend"\)\)/);
  assert.doesNotMatch(crossLayer, /has_dist\s*=\s*\(DIST\s*\/\s*"assets"\)\.is_dir\(\)/);

  const runtime = read("product/recon/agent_runtime/test_runtime.py");
  assert.doesNotMatch(runtime, /\(PRODUCT\s*\/\s*['"]app\/dist['"]\)\.is_dir\(\)/);
  assert.match(runtime, /recon\/agent_runtime\/rollback\.mjs/);
  assert.match(runtime, /recon\/agent_runtime\/rounds\.mjs/);

  const rounds = read("product/recon/agent_runtime/rounds.mjs");
  assert.doesNotMatch(rounds, /app\/dist\/assets/);
  assert.match(rounds, /release\/frontend\/agent\/runtime\.js/);

  const rollback = read("product/recon/agent_runtime/rollback.mjs");
  assert.doesNotMatch(rollback, /app\/dist\/assets/);
  assert.match(rollback, /design\/archive\/legacy-frontend-patch\/scripts\/ol_model_dialog\.js/);
  assert.match(rollback, /design\/archive\/legacy-frontend-patch\/scripts\/ol_context_wave3\.js/);
  assert.match(rollback, /release\/frontend\/agent/);

  const waveRun = read("product/recon/wave3_browser/run.py");
  const waveCompose = read("product/recon/wave3_browser/check_composition.py");
  assert.doesNotMatch(waveRun, /product\/release\/frontend\/patch_browser_wave3\.py/);
  assert.doesNotMatch(waveCompose, /product\/release\/frontend\/patch_browser_wave3\.py/);
});
