import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import * as fsp from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(process.env.OPENLUMIND_DIST || join(HERE, "../../app/dist"));
const ASSETS = join(DIST, "assets");

const { runOpenLumindTestFlow } = await import(pathToFileURL(join(ASSETS, "ol_test_flow.js")).href);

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
function encodeRgbaToPngDataUrl({ width, height, rgba }) {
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

function makeDistRuntime(root, home, overrides = {}) {
  const backend = {
    readTextFile: (p) => fsp.readFile(p, "utf8"),
    writeTextFile: async (p, c) => {
      await fsp.mkdir(dirname(p), { recursive: true });
      await fsp.writeFile(p, c, "utf8");
      return true;
    },
    readDir: async (p) => (await fsp.readdir(p, { withFileTypes: true })).map((d) => ({
      name: d.name, path: join(p, d.name), is_dir: d.isDirectory(),
    })),
    inspectFile: async (p) => {
      try {
        const st = await fsp.stat(p);
        return { exists: true, isDir: st.isDirectory(), size: st.size };
      } catch {
        return { exists: false };
      }
    },
    deletePath: (p) => fsp.rm(p, { recursive: true, force: true }),
    homeDir: async () => home,
    readFileDataUrl: async (p) => {
      const buf = await fsp.readFile(p);
      const ext = p.toLowerCase().endsWith(".gif") ? "image/gif" : "image/png";
      return `data:${ext};base64,${buf.toString("base64")}`;
    },
    invoke: async (cmd, payload) => {
      if (cmd === "write_file_bytes") {
        await fsp.mkdir(dirname(payload.path), { recursive: true });
        await fsp.writeFile(payload.path, Buffer.from(payload.base64, "base64"));
        return true;
      }
      if (cmd === "read_file_data_url") {
        const buf = await fsp.readFile(payload.path);
        return `data:image/png;base64,${buf.toString("base64")}`;
      }
      throw new Error(`unexpected ipc ${cmd}`);
    },
    taskRunCapture: async (cwd, command) => {
      const out = execFileSync("/bin/sh", ["-c", command], { cwd: cwd || root, encoding: "utf8", timeout: 10000 });
      return { code: 0, stdout: out, stderr: "" };
    },
    automationCall: async () => ({ ok: true }),
    ...(overrides.backend || {}),
  };
  return {
    backend,
    inTauri: overrides.inTauri ?? true,
    rootPath: root,
    workspaceRoots: [root],
    t: (k) => k,
  };
}

function invokeDistFlow(args, runtime, nativeMock = async () => ({ type: "test_flow", ok: true, content: "native-driver" })) {
  const resEl = { className: "", textContent: "" };
  const action = String(args?.action || "list").trim().toLowerCase();
  const call = {
    type: "test_flow",
    action,
    path: String(args?.name || ""),
    args,
  };
  return runOpenLumindTestFlow({ call, root: runtime.rootPath, res: resEl }, runtime, nativeMock);
}

test("dist 阶段 1–4：同一套用例在 prepared dist 上全流程走通", async () => {
  const base = mkdtempSync(join(tmpdir(), "ol-dist-tf-"));
  const root = join(base, "ws");
  const home = join(base, "home");
  mkdirSync(root, { recursive: true });
  mkdirSync(home, { recursive: true });

  const baseImg = makeSolidRgba(20, 20, 40, 80, 160, 255);
  const samePng = encodeRgbaToPngDataUrl(baseImg);
  const minorPng = encodeRgbaToPngDataUrl(paintRect(baseImg, 0, 0, 1, 1, 255, 0, 0, 255)); // 0.25% <= 0.5%
  const majorPng = encodeRgbaToPngDataUrl(paintRect(baseImg, 4, 4, 4, 5, 255, 255, 0, 255)); // 5% > 0.5%

  try {
    let screenUrl = samePng;
    let captureFails = false;
    const runtime = makeDistRuntime(root, home, {
      backend: {
        automationCall: async (method, params) => {
          if (method === "screen.capture") {
            if (captureFails) throw new Error("dist capture disabled");
            return { data_url: screenUrl };
          }
          if (method === "screen.wait") return { ok: params.text === "DistReady" };
          if (method === "screen.ocr") return { boxes: [{ text: "Dist OCR Hit" }] };
          return { ok: true };
        },
      },
    });

    // 阶段 1 + 2：save / list / show / run (wait + shell)
    const saved = await invokeDistFlow({
      action: "save",
      name: "dist-smoke",
      description: "dist Stage 1-2",
      steps: [{ type: "wait", ms: 20 }, { type: "shell", command: "echo dist-ok" }],
    }, runtime);
    assert.equal(saved.ok, true);
    assert.match(saved.path, /\.openlumind\/flows\/dist-smoke\.json$/);

    const listed = await invokeDistFlow({ action: "list" }, runtime);
    assert.equal(listed.ok, true);
    assert.match(listed.content, /dist-smoke/);

    const shown = await invokeDistFlow({ action: "show", name: "dist-smoke", step: 2 }, runtime);
    assert.equal(shown.ok, true);
    assert.match(shown.content, /echo dist-ok/);

    const ran = await invokeDistFlow({ action: "run", name: "dist-smoke" }, runtime);
    assert.equal(ran.ok, true);
    assert.match(ran.content, /dist-ok/);

    // 阶段 3：baseline + assert_screenshot + assert_text
    const based = await invokeDistFlow({ action: "baseline", name: "dist-smoke" }, runtime);
    assert.equal(based.ok, true);
    assert.match(based.path, /\.openlumind\/flows\/\.baselines\/dist-smoke\.baseline\.png$/);

    await invokeDistFlow({
      action: "save",
      name: "dist-verify",
      steps: [
        { type: "assert_text", text: "DistReady", timeout_ms: 100 },
        { type: "assert_text", text: "Dist OCR Hit", timeout_ms: 100 },
        { type: "assert_screenshot", baseline: "dist-smoke", threshold: 0.005 },
      ],
    }, runtime);

    screenUrl = minorPng;
    const passMinor = await invokeDistFlow({ action: "run", name: "dist-verify" }, runtime);
    assert.equal(passMinor.ok, true);
    assert.match(passMinor.content, /差异 0\.25% <= 阈值 0\.50%/);

    screenUrl = majorPng;
    const failMajor = await invokeDistFlow({ action: "run", name: "dist-verify" }, runtime);
    assert.equal(failMajor.ok, false);
    assert.match(failMajor.content, /差异 5\.00% 超过阈值 0\.50%/);

    // 阶段 4：run_all + gif=true + gif 失败不改判定
    screenUrl = minorPng;
    const suiteOk = await invokeDistFlow({ action: "run_all", gif: true }, runtime);
    assert.equal(suiteOk.ok, true);
    assert.match(suiteOk.content, /共 2 条（passed=2，failed=0，skipped=0/);
    const gifRaw = readFileSync(join(root, ".openlumind/flows/.runs/dist-smoke.gif"));
    assert.equal(gifRaw.slice(0, 6).toString("ascii"), "GIF89a");

    captureFails = true;
    const gifResilient = await invokeDistFlow({ action: "run", name: "dist-smoke", gif: true }, runtime);
    assert.equal(gifResilient.ok, true);
    assert.match(gifResilient.gifError, /dist capture disabled/);
    captureFails = false;

    // 清理后校验原生驱动式用例（{ tool: "browser" }）仍转交 __olNativeTestFlow
    await invokeDistFlow({ action: "remove", name: "dist-verify" }, runtime);
    let nativeCalled = 0;
    const driverRes = await invokeDistFlow({
      action: "save",
      name: "legacy-driver",
      steps: [{ tool: "browser", action: "goto", url: "https://example.com" }],
    }, runtime, async () => {
      nativeCalled++;
      return { type: "test_flow", ok: true, content: "delegated-native" };
    });
    assert.equal(nativeCalled, 1);
    assert.equal(driverRes.content, "delegated-native");

    // 验证主 bundle 中提取出的 XYt 包装壳确实调用 __olRunTestFlow
    const mainCandidates = (await fsp.readdir(ASSETS)).filter((f) => /^main-.*\.js$/.test(f));
    const mainBundle = mainCandidates
      .map((f) => readFileSync(join(ASSETS, f), "utf8"))
      .find((txt) => txt.includes("XYt(")) || "";
    assert.match(mainBundle, /\/\*openlumind-testflow-v1\*\/async function XYt\(_0x276e6c\)\{return __olRunTestFlow\(_0x276e6c,_0x488334,__olNativeTestFlow\);\}/);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});
