// 正式 build/install 对未验收 Next 的默认拒绝门禁。
//
// 这不是文本断言：在临时目录复制 install_app.sh 与验收状态文件，用临时 HOME、
// 日志桩命令和伪装的已装包/已构建产物实际执行脚本，确认拒绝发生在任何副作用之前，
// 同时 verify / rollback 对现有正式用户路径仍可用。放行路径只在临时副本里把验收
// 状态改为 accepted 来验证，绝不触碰真实 HOME、真实安装包或真实构建产物。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(HERE, "..", "..", "..");
const INSTALL_SRC = join(REPO_ROOT, "product", "scripts", "install_app.sh");
const ACCEPTANCE_SRC = join(REPO_ROOT, "product", "scripts", "next_acceptance.txt");

function writeExecutable(path, body) {
  writeFileSync(path, body);
  chmodSync(path, 0o755);
}

function makeStub(binDir, name, logEnvName = "STUB_LOG") {
  writeExecutable(
    join(binDir, name),
    `#!/bin/sh\nprintf '%s %s\\n' ${JSON.stringify(name)} "$*" >> "$${logEnvName}"\nexit 0\n`,
  );
}

function makeLayout(prefix) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const scriptsDir = join(root, "product", "scripts");
  const appDir = join(root, "product", "app");
  const home = join(root, "home");
  const binDir = join(root, "stub-bin");
  mkdirSync(scriptsDir, { recursive: true });
  mkdirSync(appDir, { recursive: true });
  mkdirSync(join(home, "Applications"), { recursive: true });
  mkdirSync(binDir, { recursive: true });
  const script = join(scriptsDir, "install_app.sh");
  copyFileSync(INSTALL_SRC, script);
  chmodSync(script, 0o755);
  copyFileSync(ACCEPTANCE_SRC, join(scriptsDir, "next_acceptance.txt"));
  return {
    root,
    script,
    appDir,
    home,
    binDir,
    acceptance: join(scriptsDir, "next_acceptance.txt"),
    log: join(root, "stub.log"),
  };
}

function runScript(layout, args) {
  return spawnSync("bash", [layout.script, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      HOME: layout.home,
      PATH: `${layout.binDir}:${process.env.PATH}`,
      STUB_LOG: layout.log,
    },
  });
}

function writePlist(path, id = "ai.openlumind") {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(
    path,
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n` +
      `<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>\n`,
  );
}

function makeAppBundle(bundleDir, mainContent, { full = false } = {}) {
  const macos = join(bundleDir, "Contents", "MacOS");
  mkdirSync(macos, { recursive: true });
  writePlist(join(bundleDir, "Contents", "Info.plist"));
  const main = join(macos, "lumind-ide");
  writeExecutable(main, `#!/bin/sh\n# ${mainContent}\nexit 0\n`);
  if (full) {
    writeExecutable(join(macos, "openlumind-brain"), "#!/bin/sh\nexit 0\n");
    writeExecutable(join(macos, "openlumind-browser-host"), "#!/bin/sh\nexit 0\n");
    writeExecutable(join(macos, "automation-server"), "#!/bin/sh\nexit 0\n");
  }
  return main;
}

function listTree(dir, prefix = "") {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(`${rel}/`, ...listTree(full, rel));
    else out.push(`${rel}:${readFileSync(full).toString("base64")}`);
  }
  return out;
}

function installCodesignStub(binDir) {
  writeExecutable(
    join(binDir, "codesign"),
    `#!/bin/sh
case " $* " in
  *" -dvvv "*) printf 'Authority=Lumind Local Signing\\n' ;;
  *" -d -r- "*) printf 'designated => identifier "ai.openlumind"\\n' ;;
esac
exit 0
`,
  );
}

test("验收状态默认是 pending，正式 build / install 都必须显式放行", () => {
  const state = readFileSync(ACCEPTANCE_SRC, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  assert.equal(state[0], "pending", "未验收时 next_acceptance.txt 必须保持 pending");
});

test("默认拒绝 install：已有构建产物也拒绝，且不触碰已装包、备份与桩命令", { skip: process.platform !== "darwin" }, () => {
  const layout = makeLayout("ol-next-gate-install-");
  try {
    // 伪装成“已经存在一个可安装的 Next 产物”，直接跑 install 也不能绕过。
    makeAppBundle(join(layout.appDir, "target/release/bundle/macos/OpenLumind.app"), "candidate", { full: true });
    const installed = join(layout.home, "Applications", "OpenLumind.app");
    makeAppBundle(installed, "installed-official", { full: true });
    const backup = join(layout.home, "Applications", "OpenLumind.app.bak-20260101-000000");
    makeAppBundle(backup, "rollback-official", { full: true });
    for (const name of ["pnpm", "uv", "npm", "cargo", "lipo", "codesign", "security", "ditto", "xattr", "mv", "rm", "cp", "mkdir", "shasum", "python3"]) {
      makeStub(layout.binDir, name);
    }
    const appsBefore = listTree(join(layout.home, "Applications"));
    const candidateBefore = listTree(join(layout.appDir, "target/release/bundle/macos/OpenLumind.app"));

    const res = runScript(layout, ["install"]);
    assert.notEqual(res.status, 0, "未验收 Next 的 install 必须失败");
    assert.match(`${res.stdout}${res.stderr}`, /REFUSED/, "拒绝信息必须说明被门禁拦截");
    assert.match(res.stderr, /未通过验收/, "拒绝信息必须说明 Next 尚未通过验收");
    assert.equal(existsSync(layout.log) ? readFileSync(layout.log, "utf8") : "", "",
      "门禁必须在 verify_bundle、rm、ditto、mv、登记等任何外部命令前触发");
    assert.deepEqual(listTree(join(layout.home, "Applications")), appsBefore,
      "拒绝后已装正式版与回滚点必须逐字节不变");
    assert.deepEqual(listTree(join(layout.appDir, "target/release/bundle/macos/OpenLumind.app")), candidateBefore,
      "拒绝后已有构建产物必须保持不变");
    assert.equal(existsSync(`${installed}.new`), false, "不得留下暂存目录");
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("默认拒绝 build：副作用开始前退出，不调用构建或文件操作命令", { skip: process.platform !== "darwin" }, () => {
  const layout = makeLayout("ol-next-gate-build-");
  try {
    for (const name of ["pnpm", "uv", "npm", "cargo", "lipo", "codesign", "security", "ditto", "xattr", "mv", "rm", "cp", "mkdir", "shasum", "python3"]) {
      makeStub(layout.binDir, name);
    }
    const res = runScript(layout, ["build"]);
    assert.notEqual(res.status, 0, "未验收 Next 的 build 必须失败");
    assert.match(`${res.stdout}${res.stderr}`, /REFUSED/);
    assert.equal(existsSync(layout.log) ? readFileSync(layout.log, "utf8") : "", "",
      "build 门禁必须在 pnpm/uv/npm/mkdir 等任何副作用前触发");
    assert.equal(existsSync(join(layout.appDir, "target")), false, "拒绝后不得创建 target 产物目录");
    assert.equal(existsSync(join(layout.appDir, "node_modules")), false);
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("验收状态改为 accepted 后门禁放行（仅在临时副本内验证）", { skip: process.platform !== "darwin" }, () => {
  const layout = makeLayout("ol-next-gate-accepted-");
  try {
    writeFileSync(layout.acceptance, "# temp acceptance\naccepted\n");
    for (const name of ["pnpm", "uv", "npm", "cargo", "lipo", "codesign", "security", "ditto", "xattr", "mv", "rm", "cp", "mkdir", "shasum", "python3"]) {
      makeStub(layout.binDir, name);
    }
    const res = runScript(layout, ["build"]);
    // 桩命令不产出真实 venv，脚本会在后续步骤失败；这里只验证它确实越过了门禁。
    assert.notEqual(res.status, 0);
    assert.doesNotMatch(`${res.stdout}${res.stderr}`, /REFUSED/);
    const log = existsSync(layout.log) ? readFileSync(layout.log, "utf8") : "";
    assert.match(log, /pnpm install --frozen-lockfile/, "accepted 后应进入 build 流程");
    assert.match(log, /uv pip sync/);
    assert.match(log, /npm run verify:next/);
    assert.match(log, /npm run build:next/);
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("验收状态改为 accepted 后 install 仍走原有正式安装与回滚路径（临时 HOME）", { skip: process.platform !== "darwin" }, () => {
  const layout = makeLayout("ol-next-gate-accepted-install-");
  try {
    writeFileSync(layout.acceptance, "accepted\n");
    installCodesignStub(layout.binDir);
    copyFileSync(
      join(REPO_ROOT, "product", "scripts", "clean_build_artifacts.sh"),
      join(layout.root, "product", "scripts", "clean_build_artifacts.sh"),
    );
    const candidate = join(layout.appDir, "target/release/bundle/macos/OpenLumind.app");
    const candidateMain = makeAppBundle(candidate, "accepted-candidate", { full: true });
    const installed = join(layout.home, "Applications", "OpenLumind.app");
    makeAppBundle(installed, "previous-official", { full: true });

    const res = runScript(layout, ["install"]);
    assert.equal(res.status, 0, `accepted 后原正式安装路径必须可用：${res.stdout}${res.stderr}`);
    assert.match(res.stdout, /\[install_app\] ok/);
    const installedMain = join(installed, "Contents/MacOS/lumind-ide");
    assert.equal(readFileSync(installedMain, "utf8"), readFileSync(candidateMain, "utf8"));
    const backups = readdirSync(join(layout.home, "Applications")).filter((name) => name.startsWith("OpenLumind.app.bak-"));
    assert.equal(backups.length, 1, "原安装流程应保留一份回滚点");
    const backupMain = join(layout.home, "Applications", backups[0], "Contents/MacOS/lumind-ide");
    assert.match(readFileSync(backupMain, "utf8"), /previous-official/);
    assert.equal(existsSync(`${installed}.new`), false);
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("verify 与 rollback 不受门禁影响，现有正式用户路径仍可校验和回退", { skip: process.platform !== "darwin" }, () => {
  const layout = makeLayout("ol-next-gate-verify-");
  try {
    installCodesignStub(layout.binDir);
    const installed = join(layout.home, "Applications", "OpenLumind.app");
    const main = makeAppBundle(installed, "current-official", { full: true });

    const verify = runScript(layout, ["verify"]);
    assert.equal(verify.status, 0, `verify 必须保持可用：${verify.stdout}${verify.stderr}`);
    assert.match(verify.stdout, /\[install_app\] ok/);

    const backup = join(layout.home, "Applications", "OpenLumind.app.bak-20260101-000000");
    const backupMain = makeAppBundle(backup, "rollback-official");
    const backupMainContent = readFileSync(backupMain, "utf8");

    const rollback = runScript(layout, ["rollback"]);
    assert.equal(rollback.status, 0, `rollback 必须保持可用：${rollback.stdout}${rollback.stderr}`);
    assert.match(rollback.stdout, /\[install_app\] ok/);
    assert.equal(readFileSync(main, "utf8"), backupMainContent, "rollback 应恢复备份中的主程序");
    assert.ok(existsSync(backupMain), "回滚点本身必须保留");
    assert.equal(existsSync(`${installed}.new`), false, "回滚后不得留下暂存目录");
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});
