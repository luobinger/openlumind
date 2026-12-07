import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import {
  executeTestFlow,
  validateFlowName,
  validateFlowSteps,
} from "../src/agent/test-flow.js";
import { deflateSync } from "node:zlib";
import {
  decodeImageToRgba,
  compareRgbaImages,
  encodeAnimatedGif,
} from "../src/agent/test-flow-image.js";

const PNG_SIG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
let _crcTable = null;
function crc32(buf) {
  if (!_crcTable) {
    _crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      _crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = _crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function makePngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 4, "ascii");
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
async function encodeRgbaToPngDataUrl({ width, height, rgba }) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.subarray(y * stride, (y + 1) * stride)).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const full = Buffer.concat([
    PNG_SIG,
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", deflateSync(raw)),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
  return "data:image/png;base64," + full.toString("base64");
}

function makeMemFs(root, home) {
  const deps = {
    root,
    home,
    inTauri: true,
    readTextFile: (p) => fsp.readFile(p, "utf8"),
    writeTextFile: async (p, c) => {
      await fsp.mkdir(dirname(p), { recursive: true });
      await fsp.writeFile(p, c, "utf8");
      return true;
    },
    readDir: async (p) => {
      const entries = await fsp.readdir(p, { withFileTypes: true });
      return entries.map((d) => ({ name: d.name, path: join(p, d.name), is_dir: d.isDirectory() }));
    },
    inspectFile: async (p) => {
      try {
        const st = await fsp.stat(p);
        return { exists: true, isDir: st.isDirectory(), size: st.size };
      } catch {
        return { exists: false };
      }
    },
    deletePath: (p) => fsp.rm(p, { recursive: true, force: true }),
    readFileDataUrl: async (p) => {
      const buf = await fsp.readFile(p);
      const ext = p.toLowerCase().endsWith(".gif") ? "image/gif" : "image/png";
      return `data:${ext};base64,${buf.toString("base64")}`;
    },
    writeFileBytes: async (p, base64) => {
      await fsp.mkdir(dirname(p), { recursive: true });
      await fsp.writeFile(p, Buffer.from(base64, "base64"));
      return true;
    },
    sleep: async () => {},
  };
  return deps;
}

test("阶段 1：name 与 steps 校验（拒绝目录穿越与未知 step type）", () => {
  assert.equal(validateFlowName("../evil").ok, false);
  assert.equal(validateFlowName(".hidden").ok, false);
  assert.equal(validateFlowName("a/b").ok, false);
  assert.equal(validateFlowName("").ok, false);
  assert.equal(validateFlowName("login-smoke_1.0").ok, true);

  const badType = validateFlowSteps([{ type: "eval_js", code: "alert(1)" }]);
  assert.equal(badType.ok, false);
  assert.match(badType.error, /未知 type/);

  assert.equal(validateFlowSteps([]).ok, false);
  assert.equal(validateFlowSteps([{ type: "wait", ms: -5 }]).ok, false);
  assert.equal(validateFlowSteps([{ type: "click", x: "bad", y: 10 }]).ok, false);
  assert.equal(validateFlowSteps([{ type: "shell", command: "" }]).ok, false);

  const good = validateFlowSteps([
    { type: "wait", ms: 50 },
    { type: "click", x: 100, y: 200, button: "left" },
    { type: "shell", command: "echo ok" },
  ]);
  assert.equal(good.ok, true);
  assert.equal(good.steps.length, 3);
});

test("阶段 1：save / list / show / remove 写读一致、覆盖保护、工作区优先与坏 JSON 报错", async () => {
  const base = mkdtempSync(join(tmpdir(), "ol-testflow-s1-"));
  const root = join(base, "ws");
  const home = join(base, "home");
  mkdirSync(root, { recursive: true });
  mkdirSync(home, { recursive: true });
  try {
    const deps = makeMemFs(root, home);

    // 1. save 未知 type 直接被拒，不落盘
    const badSave = await executeTestFlow({
      action: "save", name: "bad", steps: [{ type: "bogus" }],
    }, deps);
    assert.equal(badSave.ok, false);
    assert.match(badSave.content, /未知 type/);

    // 2. save 合法 flow 到工作区 .openlumind/flows/
    const saved = await executeTestFlow({
      action: "save",
      name: "login-smoke",
      description: "登录冒烟",
      app: "OpenLumind",
      steps: [{ type: "wait", ms: 50 }, { type: "shell", command: "echo ok" }],
    }, { ...deps, now: () => "2026-12-07T01:00:00.000Z" });
    assert.equal(saved.ok, true);
    assert.equal(saved.path, join(root, ".openlumind/flows/login-smoke.json"));

    // 3. overwrite=false 覆盖保护
    const conflict = await executeTestFlow({
      action: "save",
      name: "login-smoke",
      overwrite: false,
      steps: [{ type: "wait", ms: 10 }],
    }, deps);
    assert.equal(conflict.ok, false);
    assert.match(conflict.content, /已存在/);

    // 4. overwrite=true 保留 created_at 并更新 steps
    const updated = await executeTestFlow({
      action: "save",
      name: "login-smoke",
      overwrite: true,
      description: "登录冒烟 v2",
      steps: [{ type: "wait", ms: 25 }, { type: "shell", command: "echo v2" }],
    }, { ...deps, now: () => "2026-12-07T02:00:00.000Z" });
    assert.equal(updated.ok, true);
    assert.equal(updated.flow.created_at, "2026-12-07T01:00:00.000Z");
    assert.equal(updated.flow.updated_at, "2026-12-07T02:00:00.000Z");

    // 5. 同名合并时工作区优先于 home，且 home 独有 flow 也能列出
    mkdirSync(join(home, ".openlumind/flows"), { recursive: true });
    writeFileSync(join(home, ".openlumind/flows/login-smoke.json"), JSON.stringify({
      version: 1, name: "login-smoke", description: "home-copy", steps: [{ type: "wait", ms: 999 }],
    }));
    writeFileSync(join(home, ".openlumind/flows/global-only.json"), JSON.stringify({
      version: 1, name: "global-only", description: "全局", steps: [{ type: "wait", ms: 10 }],
    }));
    // 坏 JSON 文件必须在 list 暴露且在 show 明确报错
    writeFileSync(join(root, ".openlumind/flows/broken.json"), "{not-valid-json");

    const listed = await executeTestFlow({ action: "list" }, deps);
    assert.equal(listed.ok, true);
    const byName = Object.fromEntries(listed.flows.map((f) => [f.name, f]));
    assert.equal(byName["login-smoke"].scope, "workspace");
    assert.equal(byName["login-smoke"].description, "登录冒烟 v2");
    assert.equal(byName["global-only"].scope, "user");
    assert.ok(byName["broken"].error);

    // 6. show 整份 + show 单步（1 基）+ show 越界 + show 坏 JSON
    const shown = await executeTestFlow({ action: "show", name: "login-smoke" }, deps);
    assert.equal(shown.ok, true);
    assert.equal(shown.flow.steps.length, 2);

    const shownStep = await executeTestFlow({ action: "show", name: "login-smoke", step: 2 }, deps);
    assert.equal(shownStep.ok, true);
    assert.equal(shownStep.step.type, "shell");

    const outOfRange = await executeTestFlow({ action: "show", name: "login-smoke", step: 9 }, deps);
    assert.equal(outOfRange.ok, false);

    const badJsonShow = await executeTestFlow({ action: "show", name: "broken" }, deps);
    assert.equal(badJsonShow.ok, false);
    assert.match(badJsonShow.content, /JSON 格式有误/);

    // 7. remove 删除工作区文件，删光后再删必须报错（不静默成功）
    const rm1 = await executeTestFlow({ action: "remove", name: "login-smoke" }, deps);
    assert.equal(rm1.ok, true);
    const rm2 = await executeTestFlow({ action: "remove", name: "login-smoke" }, deps);
    assert.equal(rm2.ok, true); // 第 2 次删掉的是 home 同名副本
    const rm3 = await executeTestFlow({ action: "remove", name: "login-smoke" }, deps);
    assert.equal(rm3.ok, false);
    assert.match(rm3.content, /找不到/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("阶段 2：run 执行 wait / shell / 桌面键鼠 / navigate / wait_until 与遇错即停", async () => {
  const base = mkdtempSync(join(tmpdir(), "ol-testflow-s2-"));
  const root = join(base, "ws");
  const home = join(base, "home");
  mkdirSync(root, { recursive: true });
  mkdirSync(home, { recursive: true });
  try {
    const rpcCalls = [];
    const shellCalls = [];
    const deps = {
      ...makeMemFs(root, home),
      automationCall: async (method, params) => {
        rpcCalls.push({ method, params });
        if (method === "screen.wait" && params.text === "never-appears") {
          return { ok: false, elapsed_ms: 50 };
        }
        return { status: "ok" };
      },
      runShell: async (command) => {
        shellCalls.push(command);
        if (command.includes("exit 7")) return { code: 7, stdout: "", stderr: "boom" };
        return { code: 0, stdout: "ok", stderr: "" };
      },
    };

    await executeTestFlow({
      action: "save",
      name: "full-s2",
      steps: [
        { type: "wait", ms: 20 },
        { type: "move", x: 10, y: 20 },
        { type: "click", x: 30, y: 40, button: "right" },
        { type: "type", text: "hi" },
        { type: "key", key: "enter" },
        { type: "key", key: "s", modifiers: ["cmd"] },
        { type: "navigate", url: "https://example.test" },
        { type: "wait_until", condition: "Welcome", timeout_ms: 500 },
        { type: "shell", command: "echo ok" },
      ],
    }, deps);

    const ran = await executeTestFlow({ action: "run", name: "full-s2" }, deps);
    assert.equal(ran.ok, true);
    assert.equal(ran.passed, 9);
    assert.equal(ran.failed, 0);
    assert.equal(ran.skipped, 0);
    assert.deepEqual(rpcCalls, [
      { method: "mouse.move", params: { x: 10, y: 20 } },
      { method: "mouse.click", params: { x: 30, y: 40, button: "right" } },
      { method: "keyboard.type", params: { text: "hi" } },
      { method: "keyboard.press", params: { key: "enter" } },
      { method: "keyboard.combo", params: { keys: ["cmd", "s"] } },
      { method: "browser.goto", params: { url: "https://example.test" } },
      { method: "screen.wait", params: { text: "Welcome", timeout_ms: 500 } },
    ]);
    assert.deepEqual(shellCalls, ["echo ok"]);

    // 遇错即停：第 2 步失败时，第 3 步不得执行
    await executeTestFlow({
      action: "save",
      name: "fail-fast",
      steps: [
        { type: "wait", ms: 5 },
        { type: "shell", command: "exit 7" },
        { type: "shell", command: "echo must-not-run" },
      ],
    }, deps);
    shellCalls.length = 0;
    const failedRun = await executeTestFlow({ action: "run", name: "fail-fast" }, deps);
    assert.equal(failedRun.ok, false);
    assert.equal(failedRun.passed, 1);
    assert.equal(failedRun.failed, 1);
    assert.equal(failedRun.skipped, 1);
    assert.deepEqual(shellCalls, ["exit 7"]);
    assert.match(failedRun.content, /退出码 7/);

    // 非 Tauri 环境允许 wait + shell，但拦截 click
    await executeTestFlow({
      action: "save",
      name: "desktop-gated",
      steps: [{ type: "wait", ms: 1 }, { type: "click", x: 1, y: 1 }],
    }, deps);
    const nonTauriRun = await executeTestFlow({ action: "run", name: "desktop-gated" }, { ...deps, inTauri: false });
    assert.equal(nonTauriRun.ok, false);
    assert.equal(nonTauriRun.passed, 1);
    assert.equal(nonTauriRun.failed, 1);
    assert.match(nonTauriRun.steps[1].error, /\[不可用\]/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

function makeSolidRgba(width, height, r, g, b, a = 255) {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = a;
  }
  return { width, height, rgba };
}

function paintRect(img, x0, y0, w, h, r, g, b, a = 255) {
  const out = { width: img.width, height: img.height, rgba: new Uint8Array(img.rgba) };
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const idx = (y * img.width + x) * 4;
      out.rgba[idx] = r;
      out.rgba[idx + 1] = g;
      out.rgba[idx + 2] = b;
      out.rgba[idx + 3] = a;
    }
  }
  return out;
}

test("阶段 3：PNG 编解码、像素对比阈值与 assert_screenshot / baseline / assert_text", async () => {
  const base = mkdtempSync(join(tmpdir(), "ol-testflow-s3-"));
  const root = join(base, "ws");
  const home = join(base, "home");
  mkdirSync(root, { recursive: true });
  mkdirSync(home, { recursive: true });

  // 1) 纯图像对比：20x20=400px，分别构造 0px (0%)、1px (0.25% <= 0.5%)、20px (5% > 0.5%) 与尺寸不匹配
  const baseImg = makeSolidRgba(20, 20, 32, 64, 128, 255);
  const samePng = await encodeRgbaToPngDataUrl(baseImg);
  const sameDecoded = await decodeImageToRgba(samePng);
  assert.equal(sameDecoded.width, 20);
  assert.equal(sameDecoded.height, 20);

  const minorImg = paintRect(baseImg, 0, 0, 1, 1, 250, 20, 20, 255); // 1/400 = 0.0025
  const minorPng = await encodeRgbaToPngDataUrl(minorImg);
  const majorImg = paintRect(baseImg, 10, 10, 4, 5, 255, 255, 0, 255); // 20/400 = 0.05
  const majorPng = await encodeRgbaToPngDataUrl(majorImg);
  const otherSizePng = await encodeRgbaToPngDataUrl(makeSolidRgba(16, 16, 32, 64, 128, 255));

  const cmpMinor = compareRgbaImages(baseImg, minorImg, 0.005);
  assert.equal(cmpMinor.ok, true);
  assert.equal(cmpMinor.diffPixels, 1);
  assert.equal(cmpMinor.diffRatio, 1 / 400);

  const cmpMajor = compareRgbaImages(baseImg, majorImg, 0.005);
  assert.equal(cmpMajor.ok, false);
  assert.equal(cmpMajor.diffPixels, 20);
  assert.ok(Math.abs(cmpMajor.diffRatio - 0.05) < 1e-6);
  assert.ok(cmpMajor.diffRegions.length >= 1);

  try {
    let currentScreen = samePng;
    const deps = {
      ...makeMemFs(root, home),
      automationCall: async (method, params) => {
        if (method === "screen.capture") return { data_url: currentScreen };
        if (method === "screen.wait") return { ok: params.text === "Ready" };
        if (method === "screen.ocr") return { boxes: [{ text: "Canvas Chart Ready" }] };
        if (method === "browser.content") return { content: "Page Title: Dashboard" };
        return { ok: true };
      },
    };

    // 2) baseline 先运行 flow 并写入 .baselines/ui-check.baseline.png；若 flow 失败则拒绝写基线
    await executeTestFlow({
      action: "save",
      name: "fail-before-baseline",
      steps: [{ type: "shell", command: "boom" }],
    }, deps);
    const badBase = await executeTestFlow({
      action: "baseline",
      name: "fail-before-baseline",
    }, { ...deps, runShell: async () => ({ code: 1, stdout: "", stderr: "err" }) });
    assert.equal(badBase.ok, false);
    assert.match(badBase.content, /baseline 未写入/);

    await executeTestFlow({
      action: "save",
      name: "ui-check",
      steps: [{ type: "wait", ms: 1 }],
    }, deps);
    const baseRes = await executeTestFlow({ action: "baseline", name: "ui-check" }, deps);
    assert.equal(baseRes.ok, true);
    assert.match(baseRes.path, /\.openlumind\/flows\/\.baselines\/ui-check\.baseline\.png$/);

    // 3) assert_screenshot：0% / 0.25% 通过，5% 超阈值失败，尺寸不匹配失败，缺基线失败
    await executeTestFlow({
      action: "save",
      name: "shot-verify",
      steps: [{ type: "assert_screenshot", baseline: "ui-check", threshold: 0.005 }],
    }, deps);

    currentScreen = samePng;
    const pass0 = await executeTestFlow({ action: "run", name: "shot-verify" }, deps);
    assert.equal(pass0.ok, true);
    assert.match(pass0.content, /差异 0\.00% <= 阈值 0\.50%/);

    currentScreen = minorPng;
    const passMinor = await executeTestFlow({ action: "run", name: "shot-verify" }, deps);
    assert.equal(passMinor.ok, true);
    assert.match(passMinor.content, /差异 0\.25% <= 阈值 0\.50%/);

    currentScreen = majorPng;
    const failMajor = await executeTestFlow({ action: "run", name: "shot-verify" }, deps);
    assert.equal(failMajor.ok, false);
    assert.match(failMajor.steps[0].error, /差异 5\.00% 超过阈值 0\.50%/);
    assert.match(failMajor.steps[0].error, /差异区域/);

    currentScreen = otherSizePng;
    const failSize = await executeTestFlow({ action: "run", name: "shot-verify" }, deps);
    assert.equal(failSize.ok, false);
    assert.match(failSize.steps[0].error, /尺寸不一致/);

    await executeTestFlow({
      action: "save",
      name: "missing-shot",
      steps: [{ type: "assert_screenshot", baseline: "non-existent" }],
    }, deps);
    const failMissing = await executeTestFlow({ action: "run", name: "missing-shot" }, deps);
    assert.equal(failMissing.ok, false);
    assert.match(failMissing.steps[0].error, /基线截图不存在/);

    // 4) assert_text：AX 命中 + OCR 回落 + Browser 回落 + 全不命中失败
    await executeTestFlow({
      action: "save",
      name: "text-checks",
      steps: [
        { type: "assert_text", text: "Ready", timeout_ms: 200 },
        { type: "assert_text", text: "Canvas Chart", timeout_ms: 200 },
        { type: "assert_text", text: "Dashboard", timeout_ms: 200 },
      ],
    }, deps);
    const textPass = await executeTestFlow({ action: "run", name: "text-checks" }, deps);
    assert.equal(textPass.ok, true);
    assert.match(textPass.steps[0].output, /（AX）/);
    assert.match(textPass.steps[1].output, /（OCR）/);
    assert.match(textPass.steps[2].output, /（Browser）/);

    await executeTestFlow({
      action: "save",
      name: "text-missing",
      steps: [{ type: "assert_text", text: "NeverSeenAnywhere", timeout_ms: 50 }],
    }, deps);
    const textFail = await executeTestFlow({ action: "run", name: "text-missing" }, deps);
    assert.equal(textFail.ok, false);
    assert.match(textFail.steps[0].error, /未出现在屏幕或页面文本中/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("阶段 4：run_all 汇总与 gif 生成（gif 失败不影响测试判定）", async () => {
  const base = mkdtempSync(join(tmpdir(), "ol-testflow-s4-"));
  const root = join(base, "ws");
  const home = join(base, "home");
  mkdirSync(root, { recursive: true });
  mkdirSync(home, { recursive: true });

  // 验证纯 JS GIF89a 编码头与多帧写入
  const f1 = makeSolidRgba(4, 4, 255, 0, 0, 255);
  const f2 = makeSolidRgba(4, 4, 0, 255, 0, 255);
  const gifBytes = encodeAnimatedGif([f1, f2], { delayCs: 20 });
  assert.equal(Buffer.from(gifBytes.slice(0, 6)).toString("ascii"), "GIF89a");
  assert.equal(gifBytes[gifBytes.length - 1], 0x3b);

  try {
    const pngFrame = await encodeRgbaToPngDataUrl(f1);
    let captureShouldFail = false;
    const deps = {
      ...makeMemFs(root, home),
      runShell: async (cmd) => (
        cmd.includes("fail-cmd")
          ? { code: 2, stdout: "", stderr: "boom" }
          : { code: 0, stdout: "ok", stderr: "" }
      ),
      automationCall: async (method) => {
        if (method === "screen.capture") {
          if (captureShouldFail) throw new Error("screen capture temporarily unavailable");
          return { data_url: pngFrame };
        }
        return { ok: true };
      },
    };

    await executeTestFlow({
      action: "save",
      name: "alpha-pass",
      steps: [{ type: "wait", ms: 1 }, { type: "shell", command: "echo a" }],
    }, deps);
    await executeTestFlow({
      action: "save",
      name: "beta-fail",
      steps: [{ type: "shell", command: "fail-cmd" }, { type: "wait", ms: 1 }],
    }, deps);

    // 1) run + gif=true 成功产出 .runs/<name>.gif
    const gifOk = await executeTestFlow({ action: "run", name: "alpha-pass", gif: true }, deps);
    assert.equal(gifOk.ok, true);
    assert.match(gifOk.gifPath, /\.openlumind\/flows\/\.runs\/alpha-pass\.gif$/);
    const writtenGif = await fsp.readFile(gifOk.gifPath);
    assert.equal(writtenGif.slice(0, 6).toString("ascii"), "GIF89a");

    // 2) gif 采集或写入失败时，不改变 flow 的 ok=true 判定
    captureShouldFail = true;
    const gifBrokenCapture = await executeTestFlow({ action: "run", name: "alpha-pass", gif: true }, deps);
    assert.equal(gifBrokenCapture.ok, true);
    assert.equal(gifBrokenCapture.gifPath, undefined);
    assert.match(gifBrokenCapture.gifError, /screen capture temporarily unavailable/);
    assert.match(gifBrokenCapture.content, /GIF 生成未完成（不影响测试判定）/);

    captureShouldFail = false;
    const gifBrokenWrite = await executeTestFlow(
      { action: "run", name: "alpha-pass", gif: true },
      { ...deps, writeFileBytes: async () => { throw new Error("disk full"); } },
    );
    assert.equal(gifBrokenWrite.ok, true);
    assert.match(gifBrokenWrite.gifError, /disk full/);

    // 3) run_all 汇总多条 flow 的 passed / failed / skipped
    const suiteRes = await executeTestFlow({ action: "run_all", gif: true }, { ...deps, automationCall: async () => { throw new Error("no display"); } });
    assert.equal(suiteRes.ok, false);
    assert.equal(suiteRes.total, 2);
    assert.equal(suiteRes.passed, 1);
    assert.equal(suiteRes.failed, 1);
    assert.equal(suiteRes.skipped, 0);
    assert.deepEqual(suiteRes.stepTotals, { passed: 2, failed: 1, skipped: 1 });
    assert.match(suiteRes.content, /passed=1，failed=1，skipped=0/);

    // 4) 全通过场景下 run_all 返回 ok=true 且即便 gif 失败也不变红
    await executeTestFlow({ action: "remove", name: "beta-fail" }, deps);
    await executeTestFlow({
      action: "save",
      name: "gamma-pass",
      steps: [{ type: "wait", ms: 1 }],
    }, deps);
    const allGreen = await executeTestFlow(
      { action: "run_all", gif: true },
      { ...deps, automationCall: async () => { throw new Error("headless"); } },
    );
    assert.equal(allGreen.ok, true);
    assert.equal(allGreen.total, 2);
    assert.equal(allGreen.passed, 2);
    assert.equal(allGreen.failed, 0);
    assert.match(allGreen.content, /全部 test_flow 通过：共 2 条（passed=2，failed=0，skipped=0/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
