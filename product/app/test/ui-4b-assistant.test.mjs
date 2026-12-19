import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { register } from "tsx/esm/api";

register();

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_NEXT = join(APP_ROOT, "src-next");

const {
  buildAssistantMetaSummary,
  computeContextRingMetrics,
  formatElapsedMs,
  formatTokenCount,
  normalizeAssistantTabs,
} = await import("../src-next/features/chat/ui/assistantMeta.ts");

describe("UI-4B pure helpers (assistantMeta.ts)", () => {
  test("formatElapsedMs formats durations compactly and rejects invalid inputs", () => {
    assert.equal(formatElapsedMs(undefined), null);
    assert.equal(formatElapsedMs(null), null);
    assert.equal(formatElapsedMs(-5), null);
    assert.equal(formatElapsedMs(Number.NaN), null);
    assert.equal(formatElapsedMs(0), "0s");
    assert.equal(formatElapsedMs(850), "850ms");
    assert.equal(formatElapsedMs(42_000), "42s");
    assert.equal(formatElapsedMs(651_000), "10m51s");
    assert.equal(formatElapsedMs(125_000), "2m05s");
    assert.equal(formatElapsedMs(3_725_000), "1h02m05s");
  });

  test("formatTokenCount scales tokens to k / M without trailing .0", () => {
    assert.equal(formatTokenCount(undefined), null);
    assert.equal(formatTokenCount(null), null);
    assert.equal(formatTokenCount(-10), null);
    assert.equal(formatTokenCount(Number.NaN), null);
    assert.equal(formatTokenCount(0), "0");
    assert.equal(formatTokenCount(512), "512");
    assert.equal(formatTokenCount(12_000), "12k");
    assert.equal(formatTokenCount(64_900), "64.9k");
    assert.equal(formatTokenCount(2_000_000), "2M");
    assert.equal(formatTokenCount(9_300_000), "9.3M");
  });

  test("buildAssistantMetaSummary obeys zero fake data rule", () => {
    assert.equal(buildAssistantMetaSummary({}), null);
    assert.equal(
      buildAssistantMetaSummary({
        elapsedMs: undefined,
        inputTokens: null,
        outputTokens: undefined,
        costText: "   ",
      }),
      null,
    );

    const summaryNoCost = buildAssistantMetaSummary({
      elapsedMs: 651_000,
      inputTokens: 9_300_000,
      outputTokens: 64_900,
    });
    assert.deepEqual(summaryNoCost, {
      elapsedLabel: "10m51s",
      tokensLabel: "9.3M/64.9k",
      costLabel: "¥—",
    });

    const summaryOnlyIn = buildAssistantMetaSummary({ inputTokens: 12_500 });
    assert.deepEqual(summaryOnlyIn, {
      elapsedLabel: null,
      tokensLabel: "12.5k/—",
      costLabel: "¥—",
    });

    const summaryWithCost = buildAssistantMetaSummary({
      elapsedMs: 9_000,
      costText: "¥0.08",
    });
    assert.deepEqual(summaryWithCost, {
      elapsedLabel: "9s",
      tokensLabel: null,
      costLabel: "¥0.08",
    });
  });

  test("computeContextRingMetrics clamps percentage strictly to 0..100 and sets tones", () => {
    const empty = computeContextRingMetrics(0, 128_000);
    assert.equal(empty.percent, 0);
    assert.equal(empty.usedK, 0);
    assert.equal(empty.totalK, 128);
    assert.equal(empty.tone, "normal");
    assert.equal(empty.dashOffset, empty.circumference);

    const twenty = computeContextRingMetrics(25_600, 128_000);
    assert.equal(twenty.percent, 20);
    assert.equal(twenty.usedK, 26);
    assert.equal(twenty.totalK, 128);
    assert.equal(twenty.tone, "normal");
    assert.ok(Math.abs(twenty.dashOffset - twenty.circumference * 0.8) < 1e-6);

    const warn = computeContextRingMetrics(102_400, 128_000);
    assert.equal(warn.percent, 80);
    assert.equal(warn.tone, "warning");

    const danger = computeContextRingMetrics(125_000, 128_000);
    assert.equal(danger.percent, 98);
    assert.equal(danger.tone, "danger");

    const overflow = computeContextRingMetrics(500_000, 128_000);
    assert.equal(overflow.percent, 100);
    assert.equal(overflow.dashOffset, 0);
    assert.equal(overflow.tone, "danger");

    const invalid = computeContextRingMetrics(-100, 0);
    assert.equal(invalid.percent, 0);
    assert.equal(invalid.totalK, 0);
    assert.equal(invalid.tone, "normal");

    const nanCase = computeContextRingMetrics(Number.NaN, Number.NaN);
    assert.equal(nanCase.percent, 0);
    assert.equal(nanCase.usedK, 0);
    assert.equal(nanCase.totalK, 0);
  });

  test("normalizeAssistantTabs keeps real tabs and falls back to single 新会话 tab when empty", () => {
    assert.deepEqual(normalizeAssistantTabs(undefined, "新会话"), [
      { id: "current", title: "新会话", active: true, closable: true },
    ]);
    assert.deepEqual(normalizeAssistantTabs([], "  "), [
      { id: "current", title: "新会话", active: true, closable: true },
    ]);

    const realTabs = normalizeAssistantTabs([
      { id: "s1", title: "图书馆定位" },
      { id: "s2", title: "内部评审", active: true },
    ]);
    assert.equal(realTabs.length, 2);
    assert.equal(realTabs[0].active, false);
    assert.equal(realTabs[1].active, true);
    assert.equal(realTabs[1].title, "内部评审");

    const defaultFirstActive = normalizeAssistantTabs([
      { id: "a", title: "会话 A" },
      { id: "b", title: "会话 B" },
    ]);
    assert.equal(defaultFirstActive[0].active, true);
    assert.equal(defaultFirstActive[1].active, false);
  });
});

describe("UI-4B component contracts & style guards", () => {
  const checkedFiles = [
    "features/chat/ui/assistantMeta.ts",
    "features/chat/ui/AssistantHeader.tsx",
    "features/chat/ui/PixelMascot.tsx",
    "features/chat/ui/MessageBubble.tsx",
    "features/chat/ui/ChatComposer.tsx",
    "features/chat/ui/ChatStreamView.tsx",
    "features/chat/ui/index.ts",
    "features/chat/engine/chatStore.ts",
    "app/WorkbenchActions.tsx",
  ];

  test("zero hardcoded hex colors and zero cross-feature imports across UI-4B files", () => {
    for (const rel of checkedFiles) {
      const text = readFileSync(join(SRC_NEXT, rel), "utf8");
      const codeOnly = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
      assert.doesNotMatch(
        codeOnly,
        /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/,
        `${rel} must not contain hardcoded hex colors`,
      );
      if (rel.startsWith("features/chat/")) {
        assert.doesNotMatch(
          codeOnly,
          /from\s+["'][^"']*features\/(?!chat\/)/,
          `${rel} must not cross-import other features`,
        );
      }
      if (rel === "features/chat/ui/assistantMeta.ts") {
        assert.doesNotMatch(codeOnly, /from\s+["']react["']/, "assistantMeta.ts must stay pure TS");
        assert.doesNotMatch(
          codeOnly,
          /from\s+["']@\/shared["']/,
          "assistantMeta.ts must not import @/shared JSX barrel",
        );
      }
    }
  });

  test("reading.css enforces refined heading, list marker, rhythm, and inline code pill styles", () => {
    const readingCss = readFileSync(join(SRC_NEXT, "styles/workbench/reading.css"), "utf8");
    assert.match(readingCss, /--ol-accent-2:/);
    assert.match(readingCss, /ul > li::marker\s*\{\s*color:\s*var\(--ol-accent-2,\s*var\(--ol-muted\)\)/);
    assert.match(readingCss, /font-size:\s*14px;[\s\S]*margin:\s*16px 0 6px;/);
    assert.match(readingCss, /font-size:\s*13\.5px;[\s\S]*margin:\s*16px 0 6px;/);
    assert.match(readingCss, /line-height:\s*1\.65;/);
    assert.match(readingCss, /margin:\s*0 0 8px;/);
    assert.match(readingCss, /font-size:\s*12\.5px;/);
  });

  test("cards.css contains zero hardcoded hex colors in UI-4B section", () => {
    const cardsCss = readFileSync(join(SRC_NEXT, "styles/workbench/cards.css"), "utf8");
    const marker = "/* ===== UI-4B:";
    const idx = cardsCss.indexOf(marker);
    assert.ok(idx >= 0, "expected UI-4B section marker in cards.css");
    const section = cardsCss.slice(idx).replace(/\/\*[\s\S]*?\*\//g, "");
    assert.doesNotMatch(section, /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/);
  });

  test("MessageBubble, ChatComposer, ChatStreamView, and AssistantHeader expose required UI-4B elements", () => {
    const bubble = readFileSync(join(SRC_NEXT, "features/chat/ui/MessageBubble.tsx"), "utf8");
    assert.match(bubble, /buildAssistantMetaSummary/);
    assert.match(bubble, /onFeedback\?:/);
    assert.match(bubble, /ThumbsUp/);
    assert.match(bubble, /ThumbsDown/);
    assert.match(bubble, /MoreHorizontal/);
    assert.match(bubble, /data-ol-message-meta/);
    assert.match(bubble, /ol-msg-actions/);

    const composer = readFileSync(join(SRC_NEXT, "features/chat/ui/ChatComposer.tsx"), "utf8");
    assert.match(composer, /computeContextRingMetrics/);
    assert.match(composer, /data-ol-context-ring="true"/);
    assert.match(composer, /PixelMascot variant="floating"/);
    assert.match(composer, /<button\s+disabled\s+title="语音输入尚未接入"\s+className="wb-voice">/);

    const stream = readFileSync(join(SRC_NEXT, "features/chat/ui/ChatStreamView.tsx"), "utf8");
    assert.match(stream, /headerSlot\?:/);
    assert.match(stream, /onFeedback\?:/);
    assert.match(stream, /feedbackByMessageId\?:/);
    assert.match(stream, /showMascot\?:/);
    assert.match(stream, /PixelMascot variant="docked"/);
    assert.match(stream, /self-end mr-3 -mb-1/);

    const header = readFileSync(join(SRC_NEXT, "features/chat/ui/AssistantHeader.tsx"), "utf8");
    assert.match(header, /wb-session-strip/);
    assert.match(header, /wb-team-btn/);
    assert.match(header, /normalizeAssistantTabs/);
    assert.match(header, /onOpenTeam\?:/);
    assert.match(header, /onSelectTab\?:/);
    assert.match(header, /onCloseTab\?:/);
  });
});

describe("UI-4C integration wiring & CSS cascade guards", () => {
  test("assistantSessionState pure helpers map real sessions, close tabs safely, and isolate feedback", async () => {
    const {
      buildAssistantTabs,
      resolveCloseAssistantTab,
      recordMessageFeedback,
    } = await import("../src-next/app/assistantSessionState.ts");

    // Empty session history -> undefined (falls back to single「新会话」tab, zero fake data)
    assert.equal(buildAssistantTabs([], "draft-1", []), undefined);

    const sessions = [
      { id: "s1", title: "重构规划" },
      { id: "s2", title: "" },
    ];
    const tabs = buildAssistantTabs(sessions, "s1", []);
    assert.deepEqual(tabs, [
      { id: "s1", title: "重构规划", active: true, closable: true },
      { id: "s2", title: "新会话", active: false, closable: true },
    ]);

    // Unpersisted active session appears at front without hiding history tabs
    const withDraft = buildAssistantTabs(sessions, "draft-9", ["s2"]);
    assert.deepEqual(withDraft, [
      { id: "draft-9", title: "新会话", active: true, closable: true },
      { id: "s1", title: "重构规划", active: false, closable: true },
    ]);

    // Closing active tab selects adjacent open tab
    assert.deepEqual(resolveCloseAssistantTab(tabs, "s1", "s1", []), {
      action: "close-tab",
      nextClosedTabIds: ["s1"],
      nextActiveSessionId: "s2",
    });

    // Closing inactive tab keeps active session unchanged
    assert.deepEqual(resolveCloseAssistantTab(tabs, "s1", "s2", []), {
      action: "close-tab",
      nextClosedTabIds: ["s2"],
      nextActiveSessionId: null,
    });

    // Closing the only tab collapses assistant pane instead of deleting data
    assert.deepEqual(
      resolveCloseAssistantTab(
        [{ id: "s1", title: "重构规划", active: true, closable: true }],
        "s1",
        "s1",
        [],
      ),
      { action: "close-assistant" },
    );

    // Feedback state is isolated by sessionId and ignores empty keys
    const m0 = recordMessageFeedback({}, "", "msg1", "up");
    assert.deepEqual(m0, {});
    const m1 = recordMessageFeedback(m0, "s1", "msg1", "up");
    const m2 = recordMessageFeedback(m1, "s2", "msg1", "down");
    assert.equal(m2.s1.msg1, "up");
    assert.equal(m2.s2.msg1, "down");
  });

  test("App.tsx wires multi-session tabs, team action, and message feedback", () => {
    const appSource = readFileSync(join(SRC_NEXT, "app/App.tsx"), "utf8");
    assert.match(appSource, /useAssistantSessionState/);
    assert.match(appSource, /tabs=\{assistantState\.assistantTabs\}/);
    assert.match(appSource, /onSelectTab=\{handleSelectSessionWithTab\}/);
    assert.match(appSource, /onCloseTab=\{assistantState\.handleCloseTab\}/);
    assert.match(appSource, /onOpenTeam=\{handleOpenTeam\}/);
    assert.match(appSource, /feedbackByMessageId=\{assistantState\.feedbackByMessageId\}/);
    assert.match(appSource, /onFeedback=\{assistantState\.handleFeedback\}/);
  });

  test("styles/index.css load order and cards.css composer focus/drag specificity stay conflict-free", () => {
    const indexCss = readFileSync(join(SRC_NEXT, "styles/index.css"), "utf8");
    const readingIdx = indexCss.indexOf("./workbench/reading.css");
    const cardsIdx = indexCss.indexOf("./workbench/cards.css");
    const ideIdx = indexCss.indexOf("./workbench/ide.css");
    assert.ok(readingIdx >= 0 && cardsIdx > readingIdx && ideIdx > cardsIdx);

    const cardsCss = readFileSync(join(SRC_NEXT, "styles/workbench/cards.css"), "utf8");
    assert.match(
      cardsCss,
      /:root:not\(\[data-game="on"\]\)\s+\.wb-composer-wrap\s+\.wb-composer:focus-within\s*\{/,
    );
    assert.match(
      cardsCss,
      /:root:not\(\[data-game="on"\]\)\s+\.wb-composer-wrap\s+\.wb-composer\[data-ol-dragging\]\s*\{/,
    );
  });
});
