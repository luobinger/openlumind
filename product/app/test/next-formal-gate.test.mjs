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
const GATE_SRC = join(REPO_ROOT, "product", "scripts", "next_acceptance_gate.sh");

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
  const gate = join(scriptsDir, "next_acceptance_gate.sh");
  copyFileSync(GATE_SRC, gate);
  chmodSync(gate, 0o755);
  return {
    root,
    script,
    gate,
    appDir,
    home,
    binDir,
    acceptance: join(scriptsDir, "next_acceptance.txt"),
    log: join(root, "stub.log"),
  };
}

function readLog(layout) {
  return existsSync(layout.log) ? readFileSync(layout.log, "utf8") : "";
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

test("验收判据 fail-closed：缺失、无标记、无效与互相矛盾全部拒绝，accepted 才放行", () => {
  const layout = makeLayout("ol-next-gate-markers-");
  try {
    const runGate = (entry = "criteria-test") =>
      spawnSync("bash", [layout.gate, entry], { encoding: "utf8" });
    const cases = [
      { name: "missing file", content: null, ok: false },
      { name: "empty/comments-only", content: "# only comments\n\n  # more\n", ok: false },
      { name: "pending", content: "pending\n", ok: false },
      { name: "invalid token", content: "accepted-please\n", ok: false },
      { name: "accepted-then-pending", content: "accepted\npending\n", ok: false },
      { name: "pending-then-accepted", content: "pending\naccepted\n", ok: false },
      { name: "accepted-then-rejected", content: "# c\naccepted\nrejected\n", ok: false },
      { name: "accepted with whitespace/comments", content: "# ok\n\n  accepted  \n", ok: true },
      { name: "repeated accepted", content: "accepted\naccepted\n", ok: true },
    ];
    for (const item of cases) {
      if (item.content === null) rmSync(layout.acceptance, { force: true });
      else writeFileSync(layout.acceptance, item.content);
      const res = runGate();
      if (item.ok) {
        assert.equal(res.status, 0, `${item.name} 应放行：${res.stderr}`);
      } else {
        assert.notEqual(res.status, 0, `${item.name} 必须拒绝`);
        assert.match(res.stderr, /REFUSED/, `${item.name} 拒绝信息缺少 REFUSED`);
        assert.match(res.stderr, /验收判据未满足/, `${item.name} 拒绝信息缺少判据原因`);
      }
    }
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("多条矛盾标记时 install 仍拒绝：首行 accepted 不能绕过", { skip: process.platform !== "darwin" }, () => {
  const layout = makeLayout("ol-next-gate-conflict-install-");
  try {
    writeFileSync(layout.acceptance, "accepted\npending\n");
    makeAppBundle(join(layout.appDir, "target/release/bundle/macos/OpenLumind.app"), "candidate", { full: true });
    for (const name of ["pnpm", "uv", "npm", "cargo", "lipo", "codesign", "security", "ditto", "xattr", "mv", "rm", "cp", "mkdir", "shasum", "python3"]) {
      makeStub(layout.binDir, name);
    }
    const res = runScript(layout, ["install"]);
    assert.notEqual(res.status, 0, "矛盾标记必须默认拒绝 install");
    assert.match(res.stderr, /REFUSED/);
    assert.match(res.stderr, /invalid or contradictory acceptance marker: pending/);
    assert.equal(readLog(layout), "", "矛盾标记下不得触发 verify_bundle 或安装副作用");
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("缺失或无效标记时 build 仍拒绝", { skip: process.platform !== "darwin" }, () => {
  const layout = makeLayout("ol-next-gate-bad-marker-");
  try {
    for (const name of ["pnpm", "uv", "npm", "cargo", "lipo", "codesign", "security", "ditto", "xattr", "mv", "rm", "cp", "mkdir", "shasum", "python3"]) {
      makeStub(layout.binDir, name);
    }
    for (const state of [null, "maybe\n", "accepted\nrejected\n"]) {
      if (state === null) rmSync(layout.acceptance, { force: true });
      else writeFileSync(layout.acceptance, state);
      const res = runScript(layout, ["build"]);
      assert.notEqual(res.status, 0, `标记 ${String(state)} 必须拒绝 build`);
      assert.match(res.stderr, /REFUSED/);
    }
    assert.equal(readLog(layout), "", "被拒的 build 不得调用任何构建或文件操作命令");
    assert.equal(existsSync(join(layout.appDir, "target")), false);
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("build:signed 在求值签名配置之前拒绝，accepted 后才读取密钥并调用 tauri", { skip: process.platform !== "darwin" }, () => {
  const layout = makeLayout("ol-next-gate-signed-");
  try {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "product", "app", "package.json"), "utf8"));
    const signedScript = pkg.scripts["build:signed"];
    assert.match(signedScript, /next_acceptance_gate\.sh build:signed/);
    assert.ok(
      signedScript.indexOf("next_acceptance_gate.sh") < signedScript.indexOf("cat ~/.tauri/lumind-ide.key"),
      "build:signed 必须在 cat 签名密钥之前执行验收门禁",
    );
    mkdirSync(join(layout.home, ".tauri"), { recursive: true });
    writeFileSync(join(layout.home, ".tauri", "lumind-ide.key"), "SENTINEL-KEY-MUST-NOT-BE-READ");
    writeExecutable(
      join(layout.binDir, "cat"),
      `#!/bin/sh\nprintf 'cat %s\\n' "$*" >> "$STUB_LOG"\nprintf 'SENTINEL-KEY-FROM-CAT'\n`,
    );
    writeExecutable(
      join(layout.binDir, "tauri"),
      `#!/bin/sh\nprintf 'tauri %s SIGNING_KEY=%s\\n' "$*" "$TAURI_SIGNING_PRIVATE_KEY" >> "$STUB_LOG"\nexit 0\n`,
    );
    const run = () =>
      spawnSync("bash", ["-c", signedScript], {
        cwd: layout.appDir,
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: layout.home,
          PATH: `${layout.binDir}:${process.env.PATH}`,
          STUB_LOG: layout.log,
        },
      });

    const refused = run();
    assert.notEqual(refused.status, 0, "pending 时 build:signed 必须拒绝");
    assert.match(refused.stderr, /REFUSED/);
    assert.equal(readLog(layout), "", "拒绝必须发生在 cat 签名密钥与 tauri build 之前");

    writeFileSync(layout.acceptance, "accepted\n");
    const accepted = run();
    assert.equal(accepted.status, 0, `accepted 后 build:signed 应走原签名路径：${accepted.stdout}${accepted.stderr}`);
    const log = readLog(layout);
    assert.match(log, /^cat .*lumind-ide\.key/m);
    assert.match(log, /tauri build SIGNING_KEY=SENTINEL-KEY-FROM-CAT/);
    assert.ok(log.indexOf("cat ") < log.indexOf("tauri build"), "先读取密钥再调用 tauri build");
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("默认正式 Tauri 构建的 beforeBuildCommand 接入同一门禁，pending 时在 build:next 前拒绝", () => {
  const conf = JSON.parse(readFileSync(join(REPO_ROOT, "product", "app", "src-tauri", "tauri.conf.json"), "utf8"));
  const hook = conf.build?.beforeBuildCommand;
  assert.ok(typeof hook === "string" && hook.includes("next_acceptance_gate.sh"), "beforeBuildCommand 必须接入验收门禁");
  assert.ok(
    hook.indexOf("next_acceptance_gate.sh") < hook.indexOf("npm run build:next"),
    "beforeBuildCommand 必须先过门禁再 build:next",
  );
  const layout = makeLayout("ol-next-gate-tauri-hook-");
  try {
    makeStub(layout.binDir, "npm");
    const runHook = () =>
      spawnSync("bash", ["-c", hook], {
        cwd: layout.appDir,
        encoding: "utf8",
        env: {
          ...process.env,
          HOME: layout.home,
          PATH: `${layout.binDir}:${process.env.PATH}`,
          STUB_LOG: layout.log,
        },
      });
    const refused = runHook();
    assert.notEqual(refused.status, 0, "pending 时默认 Tauri 构建钩子必须拒绝");
    assert.match(refused.stderr, /REFUSED/);
    assert.equal(readLog(layout), "", "pending 时不得执行 npm run build:next");

    writeFileSync(layout.acceptance, "accepted\n");
    const accepted = runHook();
    assert.equal(accepted.status, 0, `accepted 后钩子应继续 build:next：${accepted.stdout}${accepted.stderr}`);
    assert.match(readLog(layout), /npm run build:next/);
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("build-signed.sh 在解析签名身份与读取凭据前受同一门禁保护", { skip: process.platform !== "darwin" }, () => {
  const layout = makeLayout("ol-next-gate-build-signed-script-");
  try {
    const appScripts = join(layout.appDir, "scripts");
    mkdirSync(appScripts, { recursive: true });
    const signedSh = join(appScripts, "build-signed.sh");
    copyFileSync(join(REPO_ROOT, "product", "app", "scripts", "build-signed.sh"), signedSh);
    chmodSync(signedSh, 0o755);
    for (const name of ["python3", "security", "cat", "npm", "mktemp", "hdiutil", "xattr", "find", "grep", "codesign"]) {
      makeStub(layout.binDir, name);
    }
    const res = spawnSync("bash", [signedSh], {
      cwd: layout.root,
      encoding: "utf8",
      env: {
        ...process.env,
        HOME: layout.home,
        PATH: `${layout.binDir}:${process.env.PATH}`,
        STUB_LOG: layout.log,
        APPLE_SIGNING_IDENTITY: "Test Signing Identity",
      },
    });
    assert.notEqual(res.status, 0, "pending 时 build-signed.sh 必须拒绝");
    assert.match(res.stderr, /REFUSED/);
    assert.equal(readLog(layout), "", "拒绝必须发生在 security/python/cat/npm 等签名与构建命令前");
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("dev 调试包在 pending 下仍可构建，并显式绕开正式门禁钩子", { skip: process.platform !== "darwin" }, () => {
  const layout = makeLayout("ol-next-gate-dev-");
  try {
    makeStub(layout.binDir, "npm");
    makeStub(layout.binDir, "pnpm");
    makeStub(layout.binDir, "codesign");
    const devApp = join(layout.appDir, "target/debug/bundle/macos/OpenLumind Dev.app");
    writePlist(join(devApp, "Contents/Info.plist"), "ai.openlumind.dev");
    mkdirSync(join(devApp, "Contents/MacOS"), { recursive: true });
    writeExecutable(join(devApp, "Contents/MacOS/openlumind-brain"), "#!/bin/sh\nexit 0\n");
    const res = runScript(layout, ["dev"]);
    assert.equal(res.status, 0, `pending 不应阻塞 dev 调试包：${res.stdout}${res.stderr}`);
    assert.doesNotMatch(`${res.stdout}${res.stderr}`, /REFUSED/);
    const log = readLog(layout);
    assert.match(log, /npm run build:next/);
    assert.match(log, /pnpm tauri build --debug --bundles app --config .*"beforeBuildCommand":"npm run build:next"/);
    assert.doesNotMatch(log, /next_acceptance_gate/);
  } finally {
    rmSync(layout.root, { recursive: true, force: true });
  }
});

test("隔离 Next 与纯前端 build:next / verify:next 保持不被正式门禁改动", () => {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "product", "app", "package.json"), "utf8"));
  assert.equal(pkg.scripts["build:next"], "OPENLUMIND_FRONTEND_TRACK=next vite build --config vite.next.config.ts");
  assert.equal(
    pkg.scripts["verify:independence"],
    "node scripts/verify-next-independence.mjs --phase source --require-integrity",
  );
  assert.equal(
    pkg.scripts["verify:independence:bundle"],
    "node scripts/verify-next-independence.mjs --phase bundle --require-integrity",
  );
  assert.equal(
    pkg.scripts["verify:next"],
    "npm run typecheck:next && npm run verify:ipc && npm run verify:arch && node scripts/verify-next-build.mjs && npm run verify:independence",
  );
  assert.equal(pkg.scripts["build:desktop:next"], "bash ../scripts/build_next_app.sh");
  for (const key of ["build:next", "verify:next", "verify:independence", "verify:independence:bundle", "dev:next"]) {
    assert.doesNotMatch(pkg.scripts[key], /next_acceptance_gate/, `${key} 不应被正式门禁拦截`);
  }
  const nextConf = JSON.parse(readFileSync(join(REPO_ROOT, "product", "app", "src-tauri", "tauri.next.conf.json"), "utf8"));
  assert.equal(nextConf.build?.beforeBuildCommand, "npm run build:next", "隔离 Next 配置不改正式门禁");
  assert.equal(nextConf.identifier, "ai.openlumind.next");
  const nextScript = readFileSync(join(REPO_ROOT, "product", "scripts", "build_next_app.sh"), "utf8");
  assert.doesNotMatch(nextScript, /next_acceptance_gate/, "隔离 Next 试用构建不经过正式验收门禁");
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
