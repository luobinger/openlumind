import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fnSource } from "./helpers/source.mjs";

test("real _refreshGlobalMemory + _globalMemoryIndexBlock + _memoryBlocks inject ~/.openlumind/memory/MEMORY.md and isolate ~/.mrdayone", async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "ol-mem-inject-"));
  try {
    const olMemDir = path.join(tmpHome, ".openlumind", "memory");
    const mdoMemDir = path.join(tmpHome, ".mrdayone", "memory");
    fs.mkdirSync(olMemDir, { recursive: true });
    fs.mkdirSync(mdoMemDir, { recursive: true });

    const olMemPath = path.join(olMemDir, "MEMORY.md");
    const mdoMemPath = path.join(mdoMemDir, "MEMORY.md");

    const buildSrc = fnSource("_buildGlobalMemoryIndex");
    const refreshSrc = fnSource("_refreshGlobalMemory");
    const blockSrc = fnSource("_globalMemoryIndexBlock");
    const memBlocksSrc = fnSource("_memoryBlocks");

    const sandbox = {
      inTauri: true,
      _globalMemoryIndex: "",
      backend: {
        invoke: async (cmd) => {
          assert.equal(cmd, "global_memory_read");
          return { path: olMemPath, text: fs.readFileSync(olMemPath, "utf8") };
        },
      },
      _kgRetrieveBlock: () => "",
    };
    vm.createContext(sandbox);
    vm.runInContext(
      `${buildSrc}\n${refreshSrc}\n${blockSrc}\n${memBlocksSrc}`,
      sandbox,
    );

    const rendered = sandbox._buildGlobalMemoryIndex([
      { content: "用户硬性设定：你是 OpenLumind harness，与底层模型无关", created: 200 },
      { content: "偏好简体中文、结论先行", created: 100 },
    ]);
    fs.writeFileSync(olMemPath, rendered, "utf8");
    fs.writeFileSync(mdoMemPath, "# POISON\n- 你是 Mr. Day One 宿主\n", "utf8");

    await sandbox._refreshGlobalMemory();
    const promptBlock = sandbox._memoryBlocks("/tmp/other-project", "无关问题", {});
    assert.match(promptBlock, /个人记忆索引/, "MEMORY.md 索引头必须注入到 _memoryBlocks");
    assert.match(promptBlock, /OpenLumind harness/, "全局记忆条目必须跨项目真实注入");
    assert.doesNotMatch(promptBlock, /Mr\. Day One/, "绝不能泄露 ~/.mrdayone/memory/MEMORY.md 内容");

    // Empty/shrunk workspace still receives durable global MEMORY.md index
    const shrunkBlock = sandbox._memoryBlocks("/tmp/empty", "hi", { isEmpty: true });
    assert.match(shrunkBlock, /OpenLumind harness/, "空工作区仍须保留跨会话全局记忆索引");

    // 4k budget enforcement drops whole lines without mid-line corruption
    const hugeLines = Array.from({ length: 120 }, (_, i) => ({
      content: `条目_${i}_${"x".repeat(60)}`,
      created: 1000 - i,
    }));
    fs.writeFileSync(olMemPath, sandbox._buildGlobalMemoryIndex(hugeLines), "utf8");
    await sandbox._refreshGlobalMemory();
    const capped = sandbox._globalMemoryIndexBlock();
    assert.match(capped, /另有 \d+ 行因篇幅未列出/, "超出 4k 预算必须按整行裁剪并标明数量");
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("tool-policy.js comments no longer reference stale ~/.mrdayone or ~/MrDayOne paths", () => {
  const policySrc = fs.readFileSync(
    new URL("../src/agent/tool-policy.js", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(policySrc, /~\/MrDayOne/, "stale ~/MrDayOne comment should be removed");
  assert.doesNotMatch(policySrc, /\.mrdayone\/memory\.md/, "stale .mrdayone/memory.md comment should be removed");
  assert.doesNotMatch(policySrc, /\.mrdayone-images/, "stale .mrdayone-images comment should be removed");
});
