import assert from "node:assert/strict";
import { test } from "node:test";
import { register } from "tsx/esm/api";

register();

const {
  createDesktopTestFlowRuntime,
  createDesktopTestFlowStorage,
  createSafeRandomToken,
  createTestFlowCaptureId,
} = await import("../src-next/app/testFlowDesktopPorts.ts");
const {
  assertScreenshotDiffDimensions,
  evaluateScreenshotDiff,
  parsePngDimensions,
} = await import("../src-next/features/workflow/testFlowScreenshotCompare.ts");

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngHeaderBytes({
  width,
  height,
  bitDepth = 8,
  colorType = 6,
  compression = 0,
  filter = 0,
  interlace = 0,
}) {
  const bytes = Buffer.alloc(33);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8);
  bytes.write("IHDR", 12, "ascii");
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  bytes[24] = bitDepth;
  bytes[25] = colorType;
  bytes[26] = compression;
  bytes[27] = filter;
  bytes[28] = interlace;
  bytes.writeUInt32BE(crc32(bytes.subarray(12, 29)), 29);
  return bytes;
}

function pngHeaderBase64(options) {
  return pngHeaderBytes(options).toString("base64");
}

function taskResult(overrides = {}) {
  return {
    code: 0,
    combined: "[exit 0] ok",
    stdout: "ok",
    stderr: "",
    cancelled: false,
    timedOut: false,
    sandboxDenied: false,
    sandboxBroken: false,
    sandbox: "seatbelt",
    ...overrides,
  };
}

function createPort(overrides = {}) {
  return {
    async pathKinds(paths) {
      return paths.map(() => 0);
    },
    async createDir() {},
    async readDir() {
      return [];
    },
    async readTextFile() {
      return "";
    },
    async writeTextFile() {},
    async trashPath() {
      return { gone: true, restoreFrom: null };
    },
    async readFileBytes() {
      return "";
    },
    async deletePath() {},
    async automationCall() {
      return { status: "ok" };
    },
    async captureScreen() {
      return { ok: true };
    },
    async taskRunCapture() {
      return taskResult();
    },
    async taskCancelCapture() {
      return true;
    },
    async uiDiff() {
      return {
        similarity: 100,
        exact_ratio: 100,
        width: 1,
        height: 1,
        candidate_width: 1,
        candidate_height: 1,
        worst_regions: [],
      };
    },
    ...overrides,
  };
}

test("PNG 尺寸解析校验签名、IHDR 与 CRC，并拒绝截断或非法字段", () => {
  const header = pngHeaderBase64({ width: 1280, height: 720 });
  assert.deepEqual(parsePngDimensions(header), { width: 1280, height: 720 });
  assert.deepEqual(
    parsePngDimensions(`data:image/png;base64,${header}`),
    { width: 1280, height: 720 },
  );

  const corruptCrc = pngHeaderBytes({ width: 1280, height: 720 });
  corruptCrc[32] ^= 0xff;
  assert.equal(parsePngDimensions(corruptCrc.toString("base64")), null);
  assert.equal(
    parsePngDimensions(pngHeaderBase64({ width: 0, height: 720 })),
    null,
  );
  assert.equal(
    parsePngDimensions(pngHeaderBase64({
      width: 1280,
      height: 720,
      bitDepth: 3,
    })),
    null,
  );
  assert.equal(parsePngDimensions("data:image/png,not-base64"), null);
  assert.equal(parsePngDimensions("not*base64!"), null);
  assert.equal(parsePngDimensions(header.slice(0, -8)), null);
});

test("截图差异判断按 exact_ratio 与阈值比较，并校验 ui_diff 四项尺寸", () => {
  const expected = { width: 1280, height: 720 };
  const candidate = { width: 1440, height: 900 };
  const summary = {
    similarity: 99.9,
    exact_ratio: 99.6,
    width: 1280,
    height: 720,
    candidate_width: 1440,
    candidate_height: 900,
    worst_regions: [],
  };

  assert.doesNotThrow(() =>
    assertScreenshotDiffDimensions(summary, expected, candidate));
  assert.throws(
    () =>
      assertScreenshotDiffDimensions(
        { ...summary, candidate_width: 1280 },
        expected,
        candidate,
      ),
    /尺寸与 PNG 不一致/,
  );
  assert.equal(evaluateScreenshotDiff(summary, 0.005).equal, true);

  const perceptualOnly = evaluateScreenshotDiff(
    { ...summary, similarity: 99.99, exact_ratio: 98.0 },
    0.005,
  );
  assert.equal(perceptualOnly.equal, false);
  assert.match(perceptualOnly.diff, /像素差异 2\.00% 超过阈值 0\.50%/);
  assert.match(perceptualOnly.diff, /感知相似度 99\.99%/);
  assert.throws(
    () => evaluateScreenshotDiff({ ...summary, exact_ratio: undefined }, 0.005),
    /exact_ratio/,
  );
  assert.throws(() => evaluateScreenshotDiff(summary, 1.01), /threshold/);
});

const stepContext = {
  tempDir: "/workspace/project/.openlumind/flows/.runs/tmp/smoke-token",
  flowName: "smoke",
  stepIndex: 0,
};

test("桌面存储用 pathKinds 区分文件、目录和缺失，并兼容 trash_path 的成功回执", async () => {
  const trashCalls = [];
  const port = createPort({
    async pathKinds(paths) {
      return paths.map((path) => {
        if (path.endsWith("/flows")) return 2;
        if (path.endsWith("/flow.json")) return 1;
        return 0;
      });
    },
    async readDir() {
      return [
        { name: "flow.json", path: "/workspace/project/.openlumind/flows/flow.json", is_dir: false },
        { name: "nested", path: "/workspace/project/.openlumind/flows/nested", is_dir: true },
      ];
    },
    async trashPath(path) {
      trashCalls.push(path);
      // 与 Rust files::trash_path 当前真实回执一致：成功移动后 gone=false 且带 restoreFrom。
      return { gone: false, restoreFrom: "/mock-home/.Trash/flow.json" };
    },
  });
  const storage = createDesktopTestFlowStorage({ ipcPort: port });

  assert.deepEqual(await storage.inspect("/workspace/project/.openlumind/flows"), {
    exists: true,
    isDirectory: true,
  });
  assert.deepEqual(await storage.inspect("/workspace/project/.openlumind/flows/flow.json"), {
    exists: true,
    isDirectory: false,
  });
  assert.deepEqual(await storage.inspect("/workspace/project/.openlumind/flows/missing.json"), {
    exists: false,
    isDirectory: false,
  });
  assert.deepEqual(await storage.listDir("/workspace/project/.openlumind/flows"), [
    {
      name: "flow.json",
      path: "/workspace/project/.openlumind/flows/flow.json",
      isDirectory: false,
    },
    {
      name: "nested",
      path: "/workspace/project/.openlumind/flows/nested",
      isDirectory: true,
    },
  ]);
  assert.deepEqual(await storage.trash("/workspace/project/.openlumind/flows/flow.json"), {
    gone: true,
    restoreFrom: "/mock-home/.Trash/flow.json",
  });
  assert.deepEqual(trashCalls, ["/workspace/project/.openlumind/flows/flow.json"]);

  const unresolved = createDesktopTestFlowStorage({
    ipcPort: createPort({
      async trashPath() {
        return { gone: false, restoreFrom: null };
      },
    }),
  });
  assert.deepEqual(await unresolved.trash("/workspace/project/flow.json"), {
    gone: false,
    restoreFrom: null,
  });

  const invalidKind = createDesktopTestFlowStorage({
    ipcPort: createPort({
      async pathKinds() {
        return [9];
      },
    }),
  });
  await assert.rejects(
    invalidKind.inspect("/workspace/project/bad"),
    /无效路径类型/,
  );
});

test("安全随机 token 在 randomUUID 缺失或抛错时依次回落且始终是路径安全字符", () => {
  const uuid = "123e4567-e89b-12d3-a456-426614174000";
  assert.equal(
    createSafeRandomToken({ randomUUID: () => uuid }),
    uuid,
  );

  const bytes = Uint8Array.from({ length: 16 }, (_, index) => index + 1);
  const fromRandomBytes = createSafeRandomToken({
    randomUUID() {
      throw new Error("randomUUID unavailable");
    },
    getRandomValues(target) {
      target.set(bytes);
      return target;
    },
  });
  assert.equal(
    fromRandomBytes,
    "0102030405060708090a0b0c0d0e0f10",
  );

  const fromMutatedBuffer = createSafeRandomToken({
    randomUUID: () => "../unsafe/path",
    getRandomValues(target) {
      target.fill(0xab);
      return undefined;
    },
  });
  assert.equal(fromMutatedBuffer, "ab".repeat(16));

  const zeroFallback = createSafeRandomToken({
    randomUUID: null,
    getRandomValues(target) {
      target.fill(0);
      return target;
    },
    now: () => 123456789,
  });
  const throwingFallback = createSafeRandomToken({
    randomUUID: null,
    getRandomValues() {
      throw new Error("no Web Crypto");
    },
    now: () => 987654321,
  });
  for (const token of [zeroFallback, throwingFallback]) {
    assert.match(token, /^[A-Za-z0-9_-]{8,128}$/);
    assert.doesNotMatch(token, /[./\\\s]/);
  }
  assert.notEqual(zeroFallback, throwingFallback);
});

test("type.interval_ms 按 grapheme 逐字符输入，只在字符间等待，0 间隔保持整段输入", async () => {
  const typed = [];
  const delays = [];
  const port = createPort({
    async automationCall(method, params) {
      typed.push({ method, params });
      return { status: "ok" };
    },
  });
  const runtime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: port,
    createToken: () => "token-1",
    async waitForDelay(ms, signal) {
      delays.push({ ms, signal });
    },
  });

  const result = await runtime.executeStep(
    { type: "type", text: "A👨‍👩‍👧‍👦B", interval_ms: 15 },
    stepContext,
  );
  assert.deepEqual(
    typed.map((call) => call.params.text),
    ["A", "👨‍👩‍👧‍👦", "B"],
  );
  assert.ok(typed.every((call) => call.method === "keyboard.type"));
  assert.deepEqual(delays.map((entry) => entry.ms), [15, 15]);
  assert.equal(delays.some((entry) => entry.signal !== undefined), false);
  assert.match(result, /3 个字符/);

  typed.length = 0;
  delays.length = 0;
  await runtime.executeStep(
    { type: "type", text: "whole text", interval_ms: 0 },
    stepContext,
  );
  assert.deepEqual(typed.map((call) => call.params.text), ["whole text"]);
  assert.equal(delays.length, 0);

  for (const interval of [-1, Number.POSITIVE_INFINITY]) {
    await assert.rejects(
      runtime.executeStep(
        { type: "type", text: "x", interval_ms: interval },
        stepContext,
      ),
      /非负有限数值/,
    );
  }
});

test("type.interval_ms 在字符间隔期间响应取消，不发送后续字符", async () => {
  const controller = new AbortController();
  const typed = [];
  const port = createPort({
    async automationCall(_method, params) {
      typed.push(params.text);
      return { status: "ok" };
    },
  });
  const runtime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: port,
    createToken: () => "token-1",
    async waitForDelay(_ms, signal) {
      assert.equal(signal, controller.signal);
      controller.abort("fixture-cancel");
    },
  });

  await assert.rejects(
    runtime.executeStep(
      { type: "type", text: "abc", interval_ms: 10 },
      { ...stepContext, signal: controller.signal },
    ),
    /已取消/,
  );
  assert.deepEqual(typed, ["a"]);
});

test("wait_until 在 AX 成功后立即返回，AX 超时后回落到 OCR", async () => {
  const calls = [];
  const axRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async automationCall(method, params) {
        calls.push({ method, params });
        return { ok: true, elapsed_ms: 3 };
      },
    }),
    createToken: () => "token-1",
  });
  const axResult = await axRuntime.executeStep(
    { type: "wait_until", condition: " Ready ", timeout_ms: 1200 },
    stepContext,
  );
  assert.match(axResult, /（AX）/);
  assert.deepEqual(calls, [
    { method: "screen.wait", params: { text: "Ready", timeout_ms: 1200 } },
  ]);

  const fallbackCalls = [];
  const fallbackRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async automationCall(method, params) {
        fallbackCalls.push(method);
        if (method === "screen.wait") {
          return { ok: false, elapsed_ms: 25 };
        }
        if (method === "screen.ocr") {
          return { boxes: [{ text: "Canvas READY" }] };
        }
        throw new Error("不应调用 browser.content");
      },
    }),
    createToken: () => "token-1",
  });
  const ocrResult = await fallbackRuntime.executeStep(
    { type: "wait_until", condition: "ready", timeout_ms: 25 },
    stepContext,
  );
  assert.match(ocrResult, /（OCR）/);
  assert.deepEqual(fallbackCalls, ["screen.wait", "screen.ocr"]);
});

test("assert_text 不把泛化 status=ok 当 AX 命中，并按 OCR → Browser 回落", async () => {
  const calls = [];
  const runtime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async automationCall(method, params) {
        calls.push({ method, params });
        if (method === "screen.wait") return { status: "ok" };
        if (method === "screen.ocr") {
          throw new Error("screen.ocr unsupported");
        }
        if (method === "browser.content") {
          return { content: "<h1>Dashboard Ready</h1>" };
        }
        throw new Error(`unexpected ${method}`);
      },
    }),
    createToken: () => "token-1",
  });

  const result = await runtime.executeStep(
    { type: "assert_text", text: " dashboard ready ", timeout_ms: 123 },
    stepContext,
  );
  assert.match(result, /（Browser）/);
  assert.deepEqual(calls.map((call) => call.method), [
    "screen.wait",
    "screen.ocr",
    "browser.content",
  ]);
  assert.deepEqual(calls[0].params, { text: "dashboard ready", timeout_ms: 123 });

  const failedRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async automationCall(method) {
        if (method === "screen.wait") return { ok: false, elapsed_ms: 10 };
        if (method === "screen.ocr") return { boxes: [{ text: "Other" }] };
        if (method === "browser.content") return { content: "Nothing" };
        throw new Error(`unexpected ${method}`);
      },
    }),
    createToken: () => "token-1",
  });
  await assert.rejects(
    failedRuntime.executeStep(
      { type: "assert_text", text: "missing", timeout_ms: 10 },
      stepContext,
    ),
    (error) => {
      assert.match(error.message, /assert_text「missing」/);
      assert.match(error.message, /AX/);
      assert.match(error.message, /OCR 未命中/);
      assert.match(error.message, /Browser 未命中/);
      return true;
    },
  );
});

test("wait_until 与 assert_text 在 AX 调用期间取消后不误报成功也不继续回落", async () => {
  for (const step of [
    { type: "wait_until", condition: "Ready", timeout_ms: 1000 },
    { type: "assert_text", text: "Ready", timeout_ms: 1000 },
  ]) {
    const controller = new AbortController();
    const calls = [];
    const runtime = createDesktopTestFlowRuntime({
      projectRoot: "/workspace/project",
      ipcPort: createPort({
        async automationCall(method) {
          calls.push(method);
          controller.abort("fixture-cancel");
          return { ok: true };
        },
      }),
      createToken: () => "token-1",
    });

    await assert.rejects(
      runtime.executeStep(step, { ...stepContext, signal: controller.signal }),
      /已取消/,
    );
    assert.deepEqual(calls, ["screen.wait"]);
  }
});

test("captureBaseline 写入工作区临时截图、读取后删除，并在截图失败时如实报错", async () => {
  const dirs = new Set();
  const calls = [];
  const pngBase64 = "iVBORw0KGgo=";
  const port = createPort({
    async pathKinds(paths) {
      return paths.map((path) => (dirs.has(path) ? 2 : 0));
    },
    async createDir(path) {
      calls.push(["createDir", path]);
      dirs.add(path);
    },
    async captureScreen(path) {
      calls.push(["captureScreen", path]);
      return { ok: true, path };
    },
    async readFileBytes(path) {
      calls.push(["readFileBytes", path]);
      return pngBase64;
    },
    async deletePath(path) {
      calls.push(["deletePath", path]);
    },
  });
  const runtime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: port,
    createToken: () => "token-1",
  });
  const snapshot = await runtime.captureBaseline(
    { type: "assert_screenshot" },
    { flowName: "visual", stepIndex: 2 },
  );
  const screenshotPath =
    "/workspace/project/.openlumind/flows/.runs/visual-2-token-1.png";
  assert.equal(snapshot, pngBase64);
  assert.deepEqual(calls, [
    ["createDir", "/workspace/project/.openlumind/flows/.runs"],
    ["captureScreen", screenshotPath],
    ["readFileBytes", screenshotPath],
    ["deletePath", screenshotPath],
  ]);

  const failedCalls = [];
  const failedRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async pathKinds() {
        return [2];
      },
      async captureScreen(path) {
        failedCalls.push(["captureScreen", path]);
        return { ok: false, error: "permission denied" };
      },
      async deletePath(path) {
        failedCalls.push(["deletePath", path]);
      },
    }),
    createToken: () => "token-1",
  });
  await assert.rejects(
    failedRuntime.captureBaseline(
      { type: "assert_screenshot" },
      { flowName: "visual", stepIndex: 1 },
    ),
    /屏幕截图失败：permission denied/,
  );
  assert.equal(failedCalls[0][0], "captureScreen");
  assert.equal(failedCalls[1][0], "deletePath");
});

test("compareBaseline 在 ui_diff 前拒绝尺寸不一致，并按像素差异阈值判定", async () => {
  const calls = [];
  const target = pngHeaderBase64({ width: 100, height: 50 });
  const candidate = pngHeaderBase64({
    width: 100,
    height: 50,
    bitDepth: 16,
  });
  const runtime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async uiDiff(args) {
        calls.push(args);
        return {
          similarity: 99.9,
          exact_ratio: 99.6,
          width: 100,
          height: 50,
          candidate_width: 100,
          candidate_height: 50,
          worst_regions: [],
          verdict: "整体接近",
        };
      },
    }),
    createToken: () => "token-1",
  });
  const context = {
    flowName: "visual",
    stepIndex: 1,
    step: { type: "assert_screenshot" },
  };

  const sizeMismatch = await runtime.compareBaseline(
    target,
    pngHeaderBase64({ width: 100, height: 51 }),
    context,
  );
  assert.equal(sizeMismatch.equal, false);
  assert.match(sizeMismatch.diff, /尺寸不一致：基准 100×50，当前 100×51/);
  assert.equal(calls.length, 0);

  await assert.rejects(
    runtime.compareBaseline("not-a-png", candidate, context),
    /不是可识别的 PNG/,
  );
  assert.equal(calls.length, 0);

  const within = await runtime.compareBaseline(target, candidate, context);
  assert.equal(within.equal, true);
  assert.match(within.diff, /像素差异 0\.40% <= 阈值 0\.50%/);
  assert.deepEqual(calls, [{ target, candidate }]);

  const strict = await runtime.compareBaseline(target, candidate, {
    ...context,
    step: { type: "assert_screenshot", threshold: 0.001 },
  });
  assert.equal(strict.equal, false);
  assert.match(strict.diff, /像素差异 0\.40% 超过阈值 0\.10%/);
});

test("compareBaseline 对相同快照跳过 ui_diff，并拒绝后端回报的错误尺寸", async () => {
  const snapshot = pngHeaderBase64({ width: 64, height: 32 });
  let diffCalls = 0;
  const exactRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async uiDiff() {
        diffCalls += 1;
        throw new Error("相同快照不应调用 ui_diff");
      },
    }),
    createToken: () => "token-1",
  });
  const exact = await exactRuntime.compareBaseline(snapshot, snapshot, {
    flowName: "visual",
    stepIndex: 1,
    step: { type: "assert_screenshot" },
  });
  assert.equal(exact.equal, true);
  assert.match(exact.diff, /完全一致像素 100\.00%/);
  assert.equal(diffCalls, 0);

  const candidate = pngHeaderBase64({
    width: 64,
    height: 32,
    bitDepth: 16,
  });
  const wrongDimensionsRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async uiDiff() {
        diffCalls += 1;
        return {
          similarity: 100,
          exact_ratio: 100,
          width: 64,
          height: 32,
          candidate_width: 65,
          candidate_height: 32,
          worst_regions: [],
        };
      },
    }),
    createToken: () => "token-1",
  });
  await assert.rejects(
    wrongDimensionsRuntime.compareBaseline(snapshot, candidate, {
      flowName: "visual",
      stepIndex: 1,
      step: { type: "assert_screenshot" },
    }),
    /截图比较服务返回的尺寸与 PNG 不一致/,
  );
  assert.equal(diffCalls, 1);
});

test("cleanupTempDir 仅在回执确认目录已移入回收站时成功", async () => {
  const runtime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async trashPath() {
        return { gone: false, restoreFrom: "/mock-home/.Trash/smoke-token" };
      },
    }),
    createToken: () => "token-1",
  });
  await runtime.cleanupTempDir(
    "/workspace/project/.openlumind/flows/.runs/tmp/smoke-token",
  );

  const unresolvedRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async trashPath() {
        return { gone: false, restoreFrom: null };
      },
    }),
    createToken: () => "token-1",
  });
  await assert.rejects(
    unresolvedRuntime.cleanupTempDir(
      "/workspace/project/.openlumind/flows/.runs/tmp/smoke-token",
    ),
    /临时目录未确认移除/,
  );
});

test("shell 步骤传递 sandbox=true 与数值 captureId，并返回真实输出", async () => {
  const calls = [];
  const runtime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project/",
    ipcPort: createPort({
      async taskRunCapture(args) {
        calls.push(args);
        return taskResult({ combined: "[exit 0] hello" });
      },
    }),
    createCaptureId: () => 42,
  });
  const result = await runtime.executeStep(
    { type: "shell", command: "  echo hello  " },
    stepContext,
  );
  assert.equal(result, "[exit 0] hello");
  assert.deepEqual(calls, [{
    cwd: "/workspace/project",
    command: "echo hello",
    sandbox: true,
    captureId: 42,
    noNetwork: true,
  }]);
  await runtime.executeStep(
    { type: "shell", command: "echo approved" },
    { ...stepContext, networkApproved: true },
  );
  assert.deepEqual(calls[1], {
    cwd: "/workspace/project",
    command: "echo approved",
    sandbox: true,
    captureId: 42,
    noNetwork: false,
  });

  const generated = [createTestFlowCaptureId(), createTestFlowCaptureId()];
  assert.ok(generated.every((value) => Number.isSafeInteger(value) && value > 0));
  assert.notEqual(generated[0], generated[1]);

  let ran = 0;
  const invalidRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async taskRunCapture() {
        ran += 1;
        return taskResult();
      },
    }),
    createCaptureId: () => 0,
  });
  await assert.rejects(
    invalidRuntime.executeStep(
      { type: "shell", command: "echo nope" },
      stepContext,
    ),
    /安全的命令取消编号/,
  );
  assert.equal(ran, 0);
});

test("shell 取消时调用 taskCancelCapture 并等待 taskRunCapture 最终回执", async () => {
  const controller = new AbortController();
  const calls = [];
  let releaseFinal;
  let markStarted;
  let finalReturned = false;
  const started = new Promise((resolve) => {
    markStarted = resolve;
  });
  const finalResult = new Promise((resolve) => {
    releaseFinal = resolve;
  });
  const runtime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async taskRunCapture(args) {
        calls.push(["run", args]);
        markStarted();
        const result = await finalResult;
        finalReturned = true;
        return result;
      },
      async taskCancelCapture(captureId) {
        calls.push(["cancel", captureId]);
        releaseFinal(
          taskResult({
            code: -1,
            combined: "interrupted",
            cancelled: true,
          }),
        );
        return true;
      },
    }),
    createCaptureId: () => 9001,
  });

  const pending = runtime.executeStep(
    { type: "shell", command: "sleep 30" },
    { ...stepContext, signal: controller.signal },
  );
  await started;
  controller.abort("fixture-cancel");
  await assert.rejects(pending, /shell 步骤已取消/);

  assert.equal(finalReturned, true);
  assert.deepEqual(calls, [
    [
      "run",
      {
        cwd: "/workspace/project",
        command: "sleep 30",
        sandbox: true,
        captureId: 9001,
        noNetwork: true,
      },
    ],
    ["cancel", 9001],
  ]);
});

test("shell 预取消时不派发命令；sandbox 的 [BLOCKED] 明确归为未启动失败", async () => {
  const aborted = new AbortController();
  aborted.abort("before-start");
  const preCalls = [];
  const preCancelledRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async taskRunCapture() {
        preCalls.push("run");
        return taskResult();
      },
      async taskCancelCapture() {
        preCalls.push("cancel");
        return true;
      },
    }),
    createCaptureId: () => 77,
  });
  await assert.rejects(
    preCancelledRuntime.executeStep(
      { type: "shell", command: "sleep 30" },
      { ...stepContext, signal: aborted.signal },
    ),
    /已取消/,
  );
  assert.deepEqual(preCalls, []);

  const blockedCalls = [];
  const blockedRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async taskRunCapture(args) {
        blockedCalls.push(args);
        throw new Error(
          "[BLOCKED] 没执行：当前环境无法启用真实命令沙箱，已拒绝执行该命令（fail-closed）。",
        );
      },
    }),
    createCaptureId: () => 88,
  });
  await assert.rejects(
    blockedRuntime.executeStep(
      { type: "shell", command: "touch x" },
      stepContext,
    ),
    (error) => {
      assert.match(error.message, /shell 步骤未启动（sandbox 拒绝）/);
      assert.match(error.message, /\[BLOCKED\] 没执行/);
      return true;
    },
  );
  assert.deepEqual(blockedCalls, [{
    cwd: "/workspace/project",
    command: "touch x",
    sandbox: true,
    captureId: 88,
    noNetwork: true,
  }]);

  const genericBlockedRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async taskRunCapture() {
        throw new Error(
          "[BLOCKED] 没执行：[WORKSPACE_GONE] 工作目录不存在：/workspace/project",
        );
      },
    }),
    createCaptureId: () => 89,
  });
  await assert.rejects(
    genericBlockedRuntime.executeStep(
      { type: "shell", command: "pwd" },
      stepContext,
    ),
    (error) => {
      assert.match(error.message, /shell 步骤未启动：/);
      assert.doesNotMatch(error.message, /sandbox 拒绝/);
      assert.match(error.message, /\[WORKSPACE_GONE\]/);
      return true;
    },
  );
});

test("shell 运行期 sandboxDenied 与普通非零退出分开报告，均不冒充未启动", async () => {
  const deniedRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async taskRunCapture() {
        return taskResult({
          code: 1,
          combined: "[ERROR] [exit 1]\nwrite denied",
          sandboxDenied: true,
        });
      },
    }),
    createCaptureId: () => 101,
  });
  await assert.rejects(
    deniedRuntime.executeStep(
      { type: "shell", command: "touch /outside" },
      stepContext,
    ),
    (error) => {
      assert.match(error.message, /被沙箱拒绝写入/);
      assert.doesNotMatch(error.message, /未启动/);
      return true;
    },
  );

  const failedRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async taskRunCapture() {
        return taskResult({
          code: 7,
          combined: "[ERROR] [exit 7]\nboom",
        });
      },
    }),
    createCaptureId: () => 102,
  });
  await assert.rejects(
    failedRuntime.executeStep(
      { type: "shell", command: "exit 7" },
      stepContext,
    ),
    (error) => {
      assert.match(error.message, /shell 步骤失败（exit=7）/);
      assert.match(error.message, /boom/);
      assert.doesNotMatch(error.message, /未启动/);
      return true;
    },
  );
});

test("shell 回执必须带真实沙箱类型，缺失或 sandbox=none 即使 exit 0 也拒绝采信", async () => {
  for (const overrides of [
    { sandbox: undefined },
    { sandbox: "" },
    { sandbox: "   " },
  ]) {
    const missingSandboxRuntime = createDesktopTestFlowRuntime({
      projectRoot: "/workspace/project",
      ipcPort: createPort({
        async taskRunCapture() {
          return taskResult({ code: 0, combined: "fake success", ...overrides });
        },
      }),
      createCaptureId: () => 201,
    });
    await assert.rejects(
      missingSandboxRuntime.executeStep(
        { type: "shell", command: "echo fake" },
        stepContext,
      ),
      /回执缺少实际沙箱类型，结果不可信/,
    );
  }

  const unsandboxedRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async taskRunCapture() {
        return taskResult({
          code: 0,
          combined: "ran unconfined",
          sandbox: "none",
          sandboxBroken: false,
        });
      },
    }),
    createCaptureId: () => 202,
  });
  await assert.rejects(
    unsandboxedRuntime.executeStep(
      { type: "shell", command: "echo unconfined" },
      stepContext,
    ),
    /未在真实沙箱中运行（sandbox=none）/,
  );

  const confinedRuntime = createDesktopTestFlowRuntime({
    projectRoot: "/workspace/project",
    ipcPort: createPort({
      async taskRunCapture() {
        return taskResult({
          code: 0,
          combined: "confined ok",
          sandbox: " seatbelt ",
        });
      },
    }),
    createCaptureId: () => 203,
  });
  assert.equal(
    await confinedRuntime.executeStep(
      { type: "shell", command: "echo confined" },
      stepContext,
    ),
    "confined ok",
  );
});

// Retina 截图的基准 JSON 已落盘，却因回读误用编辑器 5 MiB 上限而报失败。
test("大截图基准保存、重读和覆盖走二进制 IPC，普通流程仍走文本接口", async () => {
  const { createTestFlowStore } = await import("../src-next/features/workflow/testFlowStore.ts");
  let disk;
  const port = createDesktopTestFlowStorage({ ipcPort: createPort({
    async pathKinds() { return [disk ? 1 : 0]; },
    async readTextFile() { throw new Error("editor 5 MiB"); },
    async writeTextFile(_, content) { disk = Buffer.from(content); },
    async readFileBytes() { return disk.toString("base64"); },
  }) });
  const store = createTestFlowStore({ projectRoot: "/project", port });
  const input = { name: "retina", step: 1, snapshot: { png: "A".repeat(10 * 1024 ** 2), title: "截图" } };
  await store.writeBaseline(input);
  assert.deepEqual((await store.readBaseline(input.name, 1)).snapshot, input.snapshot);
  await store.writeBaseline({ ...input, snapshot: "替换" }, true);
  assert.equal((await store.readBaseline(input.name, 1)).snapshot, "替换");
  await assert.rejects(port.readText("/project/flow.json"), /editor/);
  disk = Buffer.from([255]);
  await assert.rejects(store.readBaseline(input.name, 1), { code: "TEST_FLOW_STORAGE_ERROR" });
});
