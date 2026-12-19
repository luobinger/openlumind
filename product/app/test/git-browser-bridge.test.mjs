import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = fileURLToPath(new URL("../", import.meta.url));

const { ContributionRegistry } = await import("../src-next/core/registry/registry.ts");
const { createGitStore, parseWorktreePorcelain } = await import(
  "../src-next/features/git/gitStore.ts"
);
const { GIT_PANEL_CONTRIBUTION, registerDefaultGitPanel } = await import(
  "../src-next/features/git/defaultGitPanel.ts"
);
const {
  createBrowserExecutor,
  resolveLinkOpenAction,
} = await import("../src-next/features/browser/browserExecutor.ts");
const {
  computePhysicalBounds,
  createBoundsController,
} = await import("../src-next/features/browser/boundsSync.ts");
const { BROWSER_PANEL_CONTRIBUTION, registerDefaultBrowserPanel } = await import(
  "../src-next/features/browser/defaultBrowserPanel.ts"
);

function createMockGitPort(overrides = {}) {
  const calls = [];
  const state = {
    files: [
      {
        path: "/repo/a.ts",
        name: "a.ts",
        rel: "a.ts",
        code: "M",
        label: "Modified",
        staged: true,
        deleted: false,
      },
      {
        path: "/repo/b.ts",
        name: "b.ts",
        rel: "b.ts",
        code: "M",
        label: "Modified",
        staged: false,
        deleted: false,
      },
      {
        path: "/repo/c.ts",
        name: "c.ts",
        rel: "c.ts",
        code: "??",
        label: "Untracked",
        staged: false,
        deleted: false,
      },
    ],
  };

  const port = {
    async status(args) {
      calls.push(["status", args]);
      return { is_repo: true, branch: "feat/p3c", files: state.files };
    },
    async diff(args) {
      calls.push(["diff", args]);
      return `@@ -1,1 +1,1 @@\n-old\n+new (${args.rel})`;
    },
    async stage(args) {
      calls.push(["stage", args]);
      state.files = state.files.map((f) =>
        f.rel === args.rel ? { ...f, staged: true, code: f.code === "??" ? "A" : f.code } : f,
      );
    },
    async unstage(args) {
      calls.push(["unstage", args]);
      state.files = state.files.map((f) => (f.rel === args.rel ? { ...f, staged: false } : f));
    },
    async commit(args) {
      calls.push(["commit", args]);
      state.files = state.files.filter((f) => !f.staged);
      return `[feat/p3c abc1234] ${args.message}`;
    },
    async worktreeList(args) {
      calls.push(["worktreeList", args]);
      return [
        "worktree /repo",
        "HEAD 1111111",
        "branch refs/heads/main",
        "",
        "worktree /repo/.worktrees/wt-stale",
        "HEAD 2222222",
        "branch refs/heads/feat/old",
        "prunable gitdir file points to non-existent location",
      ].join("\n");
    },
    async worktreeRemove(args) {
      calls.push(["worktreeRemove", args]);
      return `removed ${args.path}`;
    },
    async fetchIncoming(args) {
      calls.push(["fetchIncoming", args]);
      return { upstream: "origin/feat/p3c", ahead: 2, behind: 1, commits: [] };
    },
    async worktreeStale(args) {
      calls.push(["worktreeStale", args]);
      return ["/repo/.worktrees/wt-stale"];
    },
    async branches(args) {
      calls.push(["branches", args]);
      return { current: state.branch ?? "feat/p3c", branches: ["main", "dev", "feat/p3c"] };
    },
    async checkout(args) {
      calls.push(["checkout", args]);
      state.branch = args.branch;
    },
    async pull(args) {
      calls.push(["pull", args]);
      return "Fast-forward 2 commits";
    },
    async push(args) {
      calls.push(["push", args]);
      return "feat/p3c -> origin/feat/p3c";
    },
    async stageAll(args) {
      calls.push(["stageAll", args]);
      state.files = state.files.map((f) => ({ ...f, staged: true, code: f.code === "??" ? "A" : f.code }));
    },
    async unstageAll(args) {
      calls.push(["unstageAll", args]);
      state.files = state.files.map((f) => ({ ...f, staged: false }));
    },
    async log(args) {
      calls.push(["log", args]);
      return [
        {
          hash: "abc1234567890",
          short_hash: "abc1234",
          author: "Tester",
          date: "2 minutes ago",
          message: "feat: add full git workflow",
          parents: ["0000000"],
          refs: ["HEAD -> feat/p3c"],
        },
      ];
    },
    async fileHead(args) {
      calls.push(["fileHead", args]);
      return `HEAD content of ${args.rel}\n`;
    },
    async writeTextFile(args) {
      calls.push(["writeTextFile", args]);
      state.files = state.files.filter((f) => f.path !== args.path && `${"/repo"}/${f.rel}` !== args.path);
    },
    async trashPath(args) {
      calls.push(["trashPath", args]);
      state.files = state.files.filter((f) => f.path !== args.path);
      return { gone: false, restore_from: "/trash/c.ts" };
    },
    async worktreeAdd(args) {
      calls.push(["worktreeAdd", args]);
      return `/repo/.openlumind/worktrees/${args.name}`;
    },
    ...overrides,
  };

  return { port, calls, state };
}

describe("P3-C Git & Worktree store", () => {
  test("groups files into staged/unstaged/untracked and supports stage/unstage/diff", async () => {
    const { port, calls } = createMockGitPort();
    const store = createGitStore(port, "/repo");

    await store.refresh();
    let snap = store.getSnapshot();
    assert.equal(snap.isRepo, true);
    assert.equal(snap.branch, "feat/p3c");
    assert.equal(snap.ahead, 2);
    assert.equal(snap.behind, 1);
    assert.equal(snap.staged.length, 1);
    assert.equal(snap.unstaged.length, 1);
    assert.equal(snap.untracked.length, 1);

    await store.stageFile("b.ts");
    snap = store.getSnapshot();
    assert.equal(snap.staged.length, 2);
    assert.equal(snap.unstaged.length, 0);

    await store.unstageFile("a.ts");
    snap = store.getSnapshot();
    assert.equal(snap.staged.length, 1);
    assert.equal(snap.unstaged.length, 1);

    await store.selectDiff("b.ts", true);
    snap = store.getSnapshot();
    assert.deepEqual(snap.selectedDiff, { rel: "b.ts", staged: true });
    assert.match(snap.diffText, /\+new \(b\.ts\)/);
    assert.ok(calls.some(([cmd]) => cmd === "diff"));

    store.dispose();
  });

  test("rejects empty commit message and refreshes after valid commit", async () => {
    const { port, calls } = createMockGitPort();
    const store = createGitStore(port, "/repo");
    await store.refresh();

    await assert.rejects(() => store.commit("   "), /提交说明不能为空/);
    assert.equal(
      calls.filter(([cmd]) => cmd === "commit").length,
      0,
      "empty commit message must not invoke IPC commit",
    );
    assert.equal(store.getSnapshot().error, "提交说明不能为空");

    const summary = await store.commit("feat: wire git store");
    assert.match(summary, /feat: wire git store/);
    assert.equal(store.getSnapshot().staged.length, 0);
    assert.equal(store.getSnapshot().lastCommitSummary, summary);

    store.dispose();
  });

  test("parses porcelain worktrees, marks stale entries, and removes local worktree", async () => {
    const { port, calls } = createMockGitPort();
    const store = createGitStore(port, "/repo");

    await store.refreshWorktrees();
    const snap = store.getSnapshot();
    assert.equal(snap.worktrees.length, 2);
    assert.equal(snap.worktrees[0].branch, "main");
    assert.equal(snap.worktrees[0].stale, false);
    assert.equal(snap.worktrees[1].stale, true);

    const parsed = parseWorktreePorcelain("worktree /tmp/wt\nHEAD abc\ndetached\n", ["wt"]);
    assert.equal(parsed[0].detached, true);
    assert.equal(parsed[0].stale, true);

    await store.removeWorktree("/repo/.worktrees/wt-stale");
    assert.ok(
      calls.some(
        ([cmd, args]) => cmd === "worktreeRemove" && args.path === "/repo/.worktrees/wt-stale",
      ),
    );
    store.dispose();
  });

  test("supports branches/checkout, pull/push with error surfacing, stageAll/unstageAll, discard, log, and worktreeAdd", async () => {
    const { port, calls } = createMockGitPort();
    const store = createGitStore(port, "/repo");

    await store.refresh();
    assert.deepEqual(store.getSnapshot().branches, ["main", "dev", "feat/p3c"]);

    await store.checkoutBranch("feat/p1-3", true);
    assert.ok(calls.some(([cmd, args]) => cmd === "checkout" && args.branch === "feat/p1-3" && args.create === true));
    assert.match(store.getSnapshot().actionMessage ?? "", /feat\/p1-3/);

    const pullRes = await store.pull();
    assert.equal(pullRes, "Fast-forward 2 commits");
    const pushRes = await store.push();
    assert.equal(pushRes, "feat/p3c -> origin/feat/p3c");

    // stageAll / unstageAll
    await store.stageAll();
    assert.equal(store.getSnapshot().staged.length, 3);
    await store.unstageAll();
    assert.equal(store.getSnapshot().staged.length, 0);

    // discard tracked modified file uses git_file_head + write_text_file
    await assert.rejects(() => store.discardFile({ rel: "a.ts", staged: true }), /取消暂存/);
    await store.discardFile({ rel: "b.ts", path: "/repo/b.ts", code: "M", label: "Modified", staged: false });
    assert.ok(calls.some(([cmd, args]) => cmd === "fileHead" && args.rel === "b.ts"));
    assert.ok(calls.some(([cmd, args]) => cmd === "writeTextFile" && args.path === "/repo/b.ts"));

    // discard untracked file uses trash_path
    await store.discardFile({ rel: "c.ts", path: "/repo/c.ts", code: "??", label: "Untracked", staged: false });
    assert.ok(calls.some(([cmd, args]) => cmd === "trashPath" && args.path === "/repo/c.ts"));

    // commit history
    await store.refreshCommits(10);
    assert.equal(store.getSnapshot().commits.length, 1);
    assert.equal(store.getSnapshot().commits[0].short_hash, "abc1234");

    // worktree creation validation + success
    await assert.rejects(() => store.createWorktree("bad/name!"), /仅支持字母/);
    const wtPath = await store.createWorktree("cand-a_1");
    assert.equal(wtPath, "/repo/.openlumind/worktrees/cand-a_1");
    assert.ok(calls.some(([cmd, args]) => cmd === "worktreeAdd" && args.name === "cand-a_1"));

    // real push error surfaces without faking success
    const failStore = createGitStore(
      createMockGitPort({
        async push() {
          throw new Error("remote rejected: non-fast-forward");
        },
      }).port,
      "/repo",
    );
    await assert.rejects(() => failStore.push(), /non-fast-forward/);
    assert.match(failStore.getSnapshot().error ?? "", /non-fast-forward/);

    failStore.dispose();
    store.dispose();
  });
});

describe("P3-C Embedded Browser executor & dual-mode link routing", () => {
  test("routes left-click to embedded_panel, modifier/middle/[↗] to external_browser, and rejects unsafe schemes", () => {
    const left = resolveLinkOpenAction("https://example.com/docs");
    assert.equal(left.action, "embedded_panel");
    assert.equal(left.url, "https://example.com/docs");

    const cmdClick = resolveLinkOpenAction("https://example.com/docs", { metaKey: true });
    assert.equal(cmdClick.action, "external_browser");

    const ctrlClick = resolveLinkOpenAction("https://example.com/docs", { ctrlKey: true });
    assert.equal(ctrlClick.action, "external_browser");

    const middleClick = resolveLinkOpenAction("https://example.com/docs", { button: 1 });
    assert.equal(middleClick.action, "external_browser");

    const explicitBtn = resolveLinkOpenAction("http://127.0.0.1:3000", { explicitExternal: true });
    assert.equal(explicitBtn.action, "external_browser");

    for (const bad of [
      "javascript:alert(1)",
      "JAVASCRIPT:void(0)",
      "vbscript:msgbox(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
    ]) {
      const decision = resolveLinkOpenAction(bad);
      assert.equal(decision.action, "reject", `expected reject for ${bad}`);
    }
  });

  test("enforces valid session scope and explicit cookie authorization gate", async () => {
    const calls = [];
    const executor = createBrowserExecutor({
      async navigate(args) {
        calls.push(["navigate", args]);
        return { diagnostics: null, title: "ok", url: args.url, text: "", screenshot: "", elements: [] };
      },
      async cookies(args) {
        calls.push(["cookies", args]);
        return { diagnostics: null, title: "", url: "", text: "", screenshot: "", elements: [] };
      },
      async paneTabs(args) {
        calls.push(["paneTabs", args]);
        return [];
      },
      async openExternal(url) {
        calls.push(["openExternal", url]);
      },
    });

    await assert.rejects(() => executor.navigate(null, "https://example.com"), /会话作用域/);
    await assert.rejects(() => executor.navigate({ sessionId: "   " }, "https://example.com"), /会话作用域/);

    const scope = { sessionId: "conv-42", conversationId: "c-42" };
    await executor.navigate(scope, "https://example.com/a");
    assert.deepEqual(calls.at(-1), ["navigate", { url: "https://example.com/a", on: "conv-42" }]);

    await assert.rejects(() => executor.readCookies(scope), /allowCookies/);
    await executor.readCookies(scope, { allowCookies: true, includeValues: true });
    assert.deepEqual(calls.at(-1), [
      "cookies",
      { domain: null, url: null, includeValues: true, on: "conv-42" },
    ]);

    await executor.openLink(scope, "https://example.com/ext", { metaKey: true });
    assert.deepEqual(calls.at(-1), ["openExternal", "https://example.com/ext"]);
  });
});

describe("P3-C Embedded Browser boundsSync & anti-occlusion", () => {
  test("computes integer-aligned physical bounds with --ui-zoom", () => {
    const b = computePhysicalBounds({ left: 400.4, top: 48.2, width: 512.3, height: 640.6 }, 1.25, true);
    assert.deepEqual(b, {
      x: 501,
      y: 60,
      width: 640,
      height: 801,
      visible: true,
    });

    const tooSmall = computePhysicalBounds({ left: 0, top: 0, width: 10, height: 10 }, 1, true);
    assert.equal(tooSmall.visible, false);
  });

  test("deduplicates identical bounds, hides immediately on overlayObscured=true, and hides on dispose", () => {
    const sent = [];
    const controller = createBoundsController((bounds) => {
      sent.push(bounds);
    });

    controller.update({
      rect: { left: 600, top: 40, width: 480, height: 700 },
      uiZoom: 1.25,
      visible: true,
      overlayObscured: false,
    });
    controller.syncNow();
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0], { x: 750, y: 50, width: 600, height: 875, visible: true });

    // 相同坐标去重
    controller.syncNow();
    assert.equal(sent.length, 1);

    // 打开设置页或弹窗遮挡时必须立即发送 visible: false 防止原生子 WKWebView 穿透遮挡
    controller.update({ overlayObscured: true });
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1], { x: 0, y: 0, width: 0, height: 0, visible: false });

    // 解除遮挡并再次显示，然后验证 dispose() 自动发送隐藏指令
    controller.update({ overlayObscured: false });
    controller.syncNow();
    assert.equal(sent.length, 3);
    assert.equal(sent[2].visible, true);

    controller.dispose();
    assert.equal(sent.length, 4);
    assert.deepEqual(sent[3], { x: 0, y: 0, width: 0, height: 0, visible: false });
  });
});

describe("P3-C microkernel panel registrations & boundary invariants", () => {
  test("registers and disposes git and browser panels cleanly", () => {
    const registry = new ContributionRegistry();
    const gitDisp = registerDefaultGitPanel(registry);
    const browserDisp = registerDefaultBrowserPanel(registry);

    assert.equal(registry.get("git")?.id, GIT_PANEL_CONTRIBUTION.id);
    assert.equal(registry.get("git")?.position, "left");
    assert.equal(registry.get("browser")?.id, BROWSER_PANEL_CONTRIBUTION.id);
    assert.equal(registry.get("browser")?.position, "right");

    gitDisp.dispose();
    browserDisp.dispose();
    assert.equal(registry.get("git"), undefined);
    assert.equal(registry.get("browser"), undefined);
  });

  test("enforces zero hardcoded hex colors, zero dangerouslySetInnerHTML, and zero cross-feature imports", () => {
    const gitDir = join(APP_ROOT, "src-next", "features", "git");
    const browserDir = join(APP_ROOT, "src-next", "features", "browser");

    for (const dir of [gitDir, browserDir]) {
      for (const name of readdirSync(dir)) {
        const text = readFileSync(join(dir, name), "utf8");
        assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(text), false, `hex color found in ${name}`);
        assert.equal(text.includes("dangerouslySetInnerHTML"), false, `dangerouslySetInnerHTML in ${name}`);
        assert.equal(text.includes("@tauri-apps/"), false, `direct @tauri-apps import in ${name}`);
      }
    }

    // Ensure GitPanel strictly uses --ol-* tokens
    const gitPanelSrc = readFileSync(join(gitDir, "GitPanel.tsx"), "utf8");
    assert.equal(/var\(--(?!ol-)/.test(gitPanelSrc), false, "GitPanel must only use --ol-* CSS variables");
  });
});
