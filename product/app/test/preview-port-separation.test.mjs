// 网页预览与 Tauri dev 的端口分离。
//
// 真实缺陷：install_app.sh preview 曾和 Tauri/Vite 开发服务器共用 5175。开发者
// 一边 `tauri dev` 一边 `install_app.sh preview` 时，后者要么启动失败，要么误占
// 端口把开发窗口打断。这里既钉配置一致，也实际占用 5175 后启动 preview，确认它
// 仍在独立端口提供 dist-next 页面。
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawn } from "node:child_process";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = join(HERE, "..");
const REPO_ROOT = join(APP_ROOT, "..", "..");
const INSTALL_SCRIPT = join(REPO_ROOT, "product", "scripts", "install_app.sh");
const INSTALL_SRC = readFileSync(INSTALL_SCRIPT, "utf8");
const VITE_NEXT_SRC = readFileSync(join(APP_ROOT, "vite.next.config.ts"), "utf8");
const TAURI_CONF = JSON.parse(readFileSync(join(APP_ROOT, "src-tauri", "tauri.conf.json"), "utf8"));
const PKG = JSON.parse(readFileSync(join(APP_ROOT, "package.json"), "utf8"));

function extractPreviewPort() {
  const m = INSTALL_SRC.match(/^PREVIEW_PORT=(\d+)\s*$/m);
  assert.ok(m, "install_app.sh 缺少明确的 PREVIEW_PORT 常量");
  return Number(m[1]);
}

function extractVitePreviewBlock() {
  const m = VITE_NEXT_SRC.match(/\bpreview:\s*\{([\s\S]*?)\n\s*\},/);
  assert.ok(m, "vite.next.config.ts 缺少 preview 配置块");
  return m[1];
}

function extractPreviewBranch() {
  const m = INSTALL_SRC.match(/^  preview\)\n([\s\S]*?)^    ;;\n/m);
  assert.ok(m, "找不到 install_app.sh 的 preview 分支");
  return m[1];
}

test("预览端口与 Tauri dev 的 5175 分离，脚本与 Vite 预览配置一致", () => {
  const devPort = Number(new URL(TAURI_CONF.build.devUrl).port);
  assert.equal(devPort, 5175, "Tauri 开发服务器端口基线变了，需同步核对预览端口");
  assert.match(TAURI_CONF.build.beforeDevCommand, /--port 5175\b/);

  const previewPort = extractPreviewPort();
  assert.notEqual(previewPort, devPort, "静态预览端口不能与 Tauri dev 共用 5175");
  assert.ok(previewPort > 0 && previewPort < 65536);

  const previewBlock = extractVitePreviewBlock();
  const vitePort = previewBlock.match(/\bport:\s*(\d+)/);
  assert.ok(vitePort, "vite.next.config.ts 的 preview 块缺少 port");
  assert.equal(Number(vitePort[1]), previewPort, "vite preview 与 install_app.sh preview 必须使用同一预览端口");
  assert.match(previewBlock, /\bhost:\s*["']127\.0\.0\.1["']/);
  assert.match(previewBlock, /\bstrictPort:\s*true\b/, "预览端口被占时应直接失败，不能静默换端口");
  assert.match(PKG.scripts["preview:next"], /vite preview[\s\S]*vite\.next\.config\.ts/,
    "preview:next 必须走包含 preview 端口的配置");

  const branch = extractPreviewBranch();
  assert.match(branch, /npm run build:next/, "preview 应先产出 dist-next");
  assert.match(branch, /python3 -m http\.server "\$PREVIEW_PORT" --bind 127\.0\.0\.1 --directory "\$APP_DIR\/dist-next"/);
  assert.match(branch, /http:\/\/127\.0\.0\.1:\$PREVIEW_PORT\//);
  assert.doesNotMatch(branch, /\b5175\b/, "preview 分支不能写死 Tauri dev 的 5175");
});

function listen(port) {
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => socket.end());
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 500 }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    });
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("timeout")));
  });
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHttp(url, marker, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const res = await httpGet(url);
      if (res.status === 200 && res.body.includes(marker)) return res.body;
      lastError = new Error(`unexpected response: ${res.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(50);
  }
  throw lastError ?? new Error("timeout");
}

test("占用 5175 时 install_app.sh preview 仍在独立端口提供 dist-next", async () => {
  const previewPort = extractPreviewPort();
  assert.notEqual(previewPort, 5175);
  const root = mkdtempSync(join(tmpdir(), "ol-preview-port-"));
  let blocker = null;
  let child = null;
  try {
    const scriptsDir = join(root, "product", "scripts");
    const appDir = join(root, "product", "app");
    const distNext = join(appDir, "dist-next");
    const binDir = join(root, "bin");
    const home = join(root, "home");
    mkdirSync(scriptsDir, { recursive: true });
    mkdirSync(distNext, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    mkdirSync(home, { recursive: true });
    const script = join(scriptsDir, "install_app.sh");
    copyFileSync(INSTALL_SCRIPT, script);
    chmodSync(script, 0o755);
    writeFileSync(join(distNext, "index.html"), "<!doctype html><title>preview-fixture-marker</title>\n");

    const npmLog = join(root, "npm.log");
    const npmStub = join(binDir, "npm");
    writeFileSync(npmStub, `#!/bin/sh\nprintf '%s\\n' "$*" >> ${JSON.stringify(npmLog)}\nexit 0\n`);
    chmodSync(npmStub, 0o755);

    // 模拟 Tauri dev 正在占用 5175；若本机已有进程占用同一端口，也等价于被占用。
    try {
      blocker = await listen(5175);
    } catch (error) {
      if (error.code !== "EADDRINUSE") throw error;
    }

    let stdout = "";
    let stderr = "";
    child = spawn("bash", [script, "preview"], {
      cwd: root,
      env: { ...process.env, HOME: home, PATH: `${binDir}:${process.env.PATH}` },
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    let body;
    try {
      body = await waitForHttp(`http://127.0.0.1:${previewPort}/index.html`, "preview-fixture-marker", 6000);
    } catch (error) {
      throw new Error(`预览未在 ${previewPort} 端口就绪：${error.message}\nstdout:\n${stdout}\nstderr:\n${stderr}`);
    }
    assert.match(body, /preview-fixture-marker/);
    assert.match(stdout, new RegExp(`http://127\\.0\\.0\\.1:${previewPort}/`));
    assert.match(readFileSync(npmLog, "utf8"), /run build:next/);
    assert.equal(child.exitCode, null, "预览服务应仍在独立端口运行");
  } finally {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          resolve();
        }, 2000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (blocker) await new Promise((resolve) => blocker.close(resolve));
    rmSync(root, { recursive: true, force: true });
  }
});
