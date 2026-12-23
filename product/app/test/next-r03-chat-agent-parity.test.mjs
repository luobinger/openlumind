import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import React, { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { register } from "tsx/esm/api";

// solarPaths.tsx 使用 classic JSX transform，Node 下需提前挂载全局 React。
globalThis.React = React;
register();

const { normalizeTargetKey } = await import("../src-next/features/agent/approvalDenialGuard.ts");
const { createLoopApproval } = await import("../src-next/features/agent/approvalPolicy.ts");
const { createEvidenceLedger } = await import("../src-next/features/agent/evidenceLedger.ts");
const { runToolLoop } = await import("../src-next/features/agent/toolLoop.ts");
const { compressImageDataUrl } = await import("../src-next/features/chat/ui/attachments.ts");
const { ToolCallCard } = await import("../src-next/features/chat/ui/ToolCallCard.tsx");
const { formatApprovalGateReason } = await import("../src-next/features/chat/ui/ApprovalDialog.tsx");

const SRC_NEXT = resolve(import.meta.dirname, "../src-next");

function makeAskLoopDeps({
  root = "/fixture",
  mode = "ask",
  approve = () => false,
  model,
  maxUserDenialsPerTurn,
}) {
  const prompts = [];
  const dispatched = [];
  const approval = createLoopApproval({
    readSecuritySettings: () => ({ defaultApprovalMode: mode, blockDangerousCommands: true }),
  });
  const ledger = createEvidenceLedger({ root, workspaceRoots: [root] });
  const deps = {
    root,
    workspaceRoots: [root],
    ledger,
    mode: approval.mode,
    securityGate: approval.securityGate,
    ...(maxUserDenialsPerTurn !== undefined ? { maxUserDenialsPerTurn } : {}),
    requestApproval: async (call, decision) => {
      prompts.push({ type: call.type, target: call.file_path ?? call.path ?? call.command ?? "", gate: decision.gate, reason: decision.reason });
      return approve(call, decision, prompts.length);
    },
    model,
    dispatch: async (call) => {
      dispatched.push({ type: call.type, path: call.file_path ?? call.path ?? "", command: call.command ?? "" });
      return { ok: true, mutated: false, exitCode: 0, content: `executed:${call.type}` };
    },
  };
  return { deps, prompts, dispatched };
}

describe("R03 chat & agent parity guards", () => {
  test("1. normalizeTargetKey unifies relative, dot-relative, backslash and absolute paths while preserving terminal keys", () => {
    assert.equal(normalizeTargetKey("sum.mjs", "/tmp/ws"), "/tmp/ws/sum.mjs");
    assert.equal(normalizeTargetKey("./sum.mjs", "/tmp/ws"), "/tmp/ws/sum.mjs");
    assert.equal(normalizeTargetKey("/tmp/ws/sum.mjs", "/tmp/ws"), "/tmp/ws/sum.mjs");
    assert.equal(normalizeTargetKey("src\\nested\\..\\sum.mjs", "/tmp/ws/"), "/tmp/ws/src/sum.mjs");
    assert.equal(normalizeTargetKey("C:\\ws\\a\\..\\b.txt", ""), "C:/ws/b.txt");
    assert.equal(normalizeTargetKey("terminal:term-1", "/tmp/ws"), "terminal:term-1");
    assert.equal(normalizeTargetKey("/", "/tmp/ws"), "/");
    assert.equal(normalizeTargetKey("   ", "/tmp/ws"), "");
  });

  test("2. rejected write target suppresses re-prompting across alias write tools and relative/absolute paths in same turn", async () => {
    const { deps, prompts, dispatched } = makeAskLoopDeps({
      approve: () => false,
      model: async ({ round }) => {
        if (round === 0) {
          return {
            text: "",
            calls: [{ id: "w1", name: "edit_file", args: { path: "sum.mjs", newString: "a+b" } }],
          };
        }
        if (round === 1) {
          return {
            text: "",
            calls: [
              { id: "w2", name: "edit_file", args: { path: "./sum.mjs", newString: "a+b" } },
              { id: "w3", name: "write_file", args: { file_path: "sum.mjs", content: "a+b" } },
              { id: "w4", name: "write_text_file", args: { path: "/fixture/sum.mjs", content: "a+b" } },
            ],
          };
        }
        return { text: "已停止修改并等待指令。", calls: [] };
      },
    });

    const result = await runToolLoop("修复 sum.mjs", deps);
    assert.equal(prompts.length, 1, "同一被拒写目标在同轮内只能弹窗 1 次");
    assert.equal(dispatched.length, 0, "被拒后必须零磁盘派发");
    assert.equal(result.receipts.length, 4);
    for (const receipt of result.receipts) {
      assert.equal(receipt.status, "denied");
      assert.equal(receipt.attempted, false);
      assert.equal(receipt.failure?.code, "USER_DENIED");
      assert.match(receipt.content, /Approval denied/);
    }
    assert.match(result.receipts[0].content, /do not retry/i);
    assert.match(result.receipts[1].content, /Auto-blocked without re-prompting/i);
  });

  test("3. rejected command suppresses duplicate command prompts in same turn", async () => {
    const { deps, prompts, dispatched } = makeAskLoopDeps({
      approve: () => false,
      model: async ({ round }) => {
        if (round === 0) {
          return { text: "", calls: [{ id: "c1", name: "task_run_capture", args: { command: "npm test" } }] };
        }
        if (round === 1) {
          return { text: "", calls: [{ id: "c2", name: "task_run_capture", args: { command: "npm test" } }] };
        }
        return { text: "命令已拒绝，不再重试。", calls: [] };
      },
    });

    const result = await runToolLoop("跑测试", deps);
    assert.equal(prompts.length, 1);
    assert.equal(dispatched.length, 0);
    assert.equal(result.receipts.length, 2);
    assert.ok(result.receipts.every((r) => r.failure?.code === "USER_DENIED" && !r.attempted));
    assert.match(result.receipts[1].content, /already explicitly rejected/i);
  });

  test("4. consecutive denial cap blocks third distinct action and circuit-breaks stubborn auto-denied rounds", async () => {
    const { deps, prompts, dispatched } = makeAskLoopDeps({
      approve: () => false,
      model: async ({ round }) => ({
        text: "",
        calls: [
          {
            id: `w-${round}`,
            name: "write_file",
            args: { path: `file-${round}.txt`, content: "retry" },
          },
        ],
      }),
    });

    const result = await runToolLoop("持续重试", deps);
    assert.equal(prompts.length, 2, "默认 maxUserDenialsPerTurn=2，只允许弹窗 2 次");
    assert.equal(dispatched.length, 0);
    assert.ok(result.rounds <= 4, `连续 2 轮全自动拒绝后必须熔断，实际 rounds=${result.rounds}`);
    assert.equal(result.outcome, "incomplete");
    assert.match(result.receipts[2].content, /consecutive approval rejection limit/i);
  });

  test("5. guard preserves per-call ask approval, distinct target approvals, AW63 scope retry and read-only calls", async () => {
    // 5a. 拒绝 a.txt 后批准 b.txt 仍正常弹窗并重置连续拒绝计数，随后 c.txt 仍可弹窗；读操作始终无弹窗。
    const distinct = makeAskLoopDeps({
      approve: (call) => call.path === "b.txt",
      model: async ({ round }) => {
        if (round === 0) {
          return {
            text: "",
            calls: [
              { id: "r0", name: "read_file", args: { file_path: "/fixture/a.txt" } },
              { id: "wa", name: "write_file", args: { path: "a.txt", content: "no" } },
              { id: "r1", name: "read_file", args: { file_path: "/fixture/a.txt" } },
              { id: "wb", name: "write_file", args: { path: "b.txt", content: "yes" } },
              { id: "wc", name: "write_file", args: { path: "c.txt", content: "ask" } },
            ],
          };
        }
        return { text: "ok", calls: [] };
      },
    });
    const r1 = await runToolLoop("混合读写与审批", distinct.deps);
    assert.equal(distinct.prompts.length, 3, "a/b/c 三个不同写目标都必须各问一次");
    assert.deepEqual(distinct.dispatched.map((d) => d.path), ["/fixture/a.txt", "/fixture/a.txt", "b.txt"]);
    assert.deepEqual(r1.receipts.map((r) => r.status), ["executed", "denied", "executed", "executed", "denied"]);

    // 5b. 同一写目标连续批准 2 次时仍然逐次弹窗（绝不缓存批准）。
    const repeatedApprove = makeAskLoopDeps({
      approve: () => true,
      model: async ({ round }) =>
        round === 0
          ? {
              text: "",
              calls: [
                { id: "p1", name: "write_file", args: { path: "same.txt", content: "1" } },
                { id: "p2", name: "write_file", args: { path: "same.txt", content: "2" } },
              ],
            }
          : { text: "done", calls: [] },
    });
    await runToolLoop("重复批准", repeatedApprove.deps);
    assert.equal(repeatedApprove.prompts.length, 2);
    assert.equal(repeatedApprove.dispatched.length, 2);

    // 5c. 模拟 AW63：strict 下非写非命令工具首次被拒后，第二次仍应弹窗并可批准。
    const scopeRetry = makeAskLoopDeps({
      mode: "strict",
      approve: (_call, _decision, count) => count === 2,
      model: async ({ round }) =>
        round === 0
          ? { text: "", calls: [{ id: "m1", name: "mcp__svc__lookup", args: { id: 1 } }] }
          : round === 1
            ? { text: "", calls: [{ id: "m2", name: "mcp__svc__lookup", args: { id: 1 } }] }
            : { text: "done", calls: [] },
    });
    const r3 = await runToolLoop("scope 重试", scopeRetry.deps);
    assert.equal(scopeRetry.prompts.length, 2);
    assert.equal(scopeRetry.dispatched.length, 1);
    assert.deepEqual(r3.receipts.map((r) => r.status), ["denied", "executed"]);

    // 5d. 模拟 E2：同批 3 个不同本地文件写入全拒绝时均各弹窗 1 次，下一轮再写任一被拒文件则 0 次弹窗。
    const sameBatch = makeAskLoopDeps({
      approve: () => false,
      model: async ({ round }) =>
        round === 0
          ? {
              text: "",
              calls: [
                { id: "b1", name: "write_file", args: { path: "one.txt", content: "1" } },
                { id: "b2", name: "write_file", args: { path: "two.txt", content: "2" } },
                { id: "b3", name: "write_file", args: { path: "three.txt", content: "3" } },
              ],
            }
          : round === 1
            ? {
                text: "",
                calls: [
                  { id: "b4", name: "edit_file", args: { path: "./two.txt", newString: "retry" } },
                ],
              }
            : { text: "stopped", calls: [] },
    });
    const r4 = await runToolLoop("同批多文件拒绝", sameBatch.deps);
    assert.equal(sameBatch.prompts.length, 3, "同批 3 个不同文件应各问 1 次");
    assert.equal(sameBatch.dispatched.length, 0);
    assert.equal(r4.receipts.length, 4);
    assert.match(r4.receipts[3].content, /Auto-blocked without re-prompting/i);
  });

  test("6. compressImageDataUrl paints white backdrop before drawImage on both primary and secondary scaled canvas passes", async () => {
    const prevDocument = globalThis.document;
    const prevImage = globalThis.Image;
    const ops = [];
    let currentW = 0;
    let currentH = 0;

    try {
      class MockImage {
        constructor() {
          this.naturalWidth = 1600;
          this.naturalHeight = 1200;
          this.width = 1600;
          this.height = 1200;
        }
        set src(_value) {
          queueMicrotask(() => this.onload?.());
        }
      }

      const ctx = {
        _fillStyle: "",
        get fillStyle() {
          return this._fillStyle;
        },
        set fillStyle(val) {
          this._fillStyle = val;
          ops.push(["fillStyle", val]);
        },
        fillRect(x, y, w, h) {
          ops.push(["fillRect", x, y, w, h]);
        },
        drawImage(_img, x, y, w, h) {
          ops.push(["drawImage", x, y, w, h]);
        },
      };

      globalThis.Image = MockImage;
      globalThis.document = {
        createElement(tag) {
          assert.equal(tag, "canvas");
          return {
            get width() {
              return currentW;
            },
            set width(val) {
              currentW = val;
            },
            get height() {
              return currentH;
            },
            set height(val) {
              currentH = val;
            },
            getContext(kind) {
              assert.equal(kind, "2d");
              return ctx;
            },
            toDataURL() {
              // 主尺寸画布故意返回大于 maxBytes 的体积以触发二次 0.7 缩放路径
              const bytes = currentW >= 1000 ? 700_000 : 120_000;
              return `data:image/jpeg;base64,${Buffer.alloc(bytes, 1).toString("base64")}`;
            },
          };
        },
      };

      const sourcePng = `data:image/png;base64,${Buffer.alloc(600_000, 2).toString("base64")}`;
      const res = await compressImageDataUrl(sourcePng, {
        maxDimension: 1280,
        maxBytes: 512 * 1024,
        initialQuality: 0.85,
        minQuality: 0.45,
      });
      assert.equal(res.compressed, true);
      assert.equal(res.mimeType, "image/jpeg");

      const drawIndices = ops
        .map((entry, idx) => (entry[0] === "drawImage" ? idx : -1))
        .filter((idx) => idx >= 0);
      assert.equal(drawIndices.length, 2, "必须验证主尺寸与二次缩放两处 drawImage 路径");
      for (const idx of drawIndices) {
        const [, , , w, h] = ops[idx];
        assert.deepEqual(ops[idx - 2], ["fillStyle", "#ffffff"]);
        assert.deepEqual(ops[idx - 1], ["fillRect", 0, 0, w, h]);
      }
    } finally {
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
      if (prevImage === undefined) delete globalThis.Image;
      else globalThis.Image = prevImage;
    }
  });

  test("7. ComposerOptions guards Escape dismissal with isImeComposing", () => {
    const source = readFileSync(resolve(SRC_NEXT, "features/chat/ui/ComposerOptions.tsx"), "utf8");
    assert.match(source, /import\s*\{\s*isImeComposing\s*\}\s*from\s*"\.\.\/\.\.\/\.\.\/shared\/keyboard"/);
    assert.match(source, /event\.key\s*===\s*"Escape"\s*&&\s*!isImeComposing\(event\)/);
  });

  test("8. ToolCallCard distinguishes USER_DENIED from gate denials and ApprovalDialog explains known gate reasons", () => {
    const userDeniedHtml = renderToStaticMarkup(
      h(ToolCallCard, {
        toolCall: {
          id: "tc-user-deny",
          name: "edit_file",
          argumentsText: '{"path":"sum.mjs"}',
          status: "failed",
          output: JSON.stringify({
            __olReceipt: true,
            status: "denied",
            gateReason: "USER_DENIED",
            content: "[USER_DENIED] Approval denied for write:edit_file:/fixture/sum.mjs",
          }),
        },
      }),
    );
    assert.match(userDeniedHtml, /data-ol-tool-card="denied"/);
    assert.match(userDeniedHtml, /用户已拒绝审批：/);
    assert.match(userDeniedHtml, /USER_DENIED/);

    const gateDeniedHtml = renderToStaticMarkup(
      h(ToolCallCard, {
        toolCall: {
          id: "tc-gate-deny",
          name: "write_file",
          argumentsText: '{"path":"/etc/hosts"}',
          status: "failed",
          output: JSON.stringify({
            __olReceipt: true,
            status: "denied",
            gateReason: "PATH_OUTSIDE_WORKSPACE",
            content: "[PATH_OUTSIDE_WORKSPACE] denied",
          }),
        },
      }),
    );
    assert.match(gateDeniedHtml, /安全门禁拦截：/);
    assert.match(gateDeniedHtml, /PATH_OUTSIDE_WORKSPACE/);

    assert.equal(
      formatApprovalGateReason("WRITE_APPROVAL_REQUIRED"),
      "写入或修改文件需人工确认（WRITE_APPROVAL_REQUIRED）",
    );
    assert.equal(
      formatApprovalGateReason("COMMAND_APPROVAL_REQUIRED"),
      "执行终端命令需人工确认（COMMAND_APPROVAL_REQUIRED）",
    );
    assert.equal(
      formatApprovalGateReason("CUSTOM_UNKNOWN_REASON"),
      "CUSTOM_UNKNOWN_REASON",
    );
    const dialogSrc = readFileSync(resolve(SRC_NEXT, "features/chat/ui/ApprovalDialog.tsx"), "utf8");
    assert.match(dialogSrc, /formatApprovalGateReason\(request\.gateReason\)/);
  });
});
