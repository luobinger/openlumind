import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_NEXT = join(APP_ROOT, "src-next");

/**
 * 将 `src-next` 相关 TS/TSX 模块编译到临时目录，以便在纯 Node 环境下直接执行测试。
 * 对依赖 Vite `import.meta.glob` 的 `shared/icons` 提供轻量运行态替身。
 */
async function loadChatModules() {
  const compileDir = mkdtempSync(join(tmpdir(), "ol-chat-cards-md-"));
  symlinkSync(join(APP_ROOT, "node_modules"), join(compileDir, "node_modules"));
  const tsFiles = [
    "shared/disposable.ts",
    "shared/ErrorBoundary.tsx",
    "core/registry/registry.ts",
    "core/registry/contributions.ts",
    "core/registry/index.ts",
    "features/chat/cards/types.ts",
    "features/chat/cards/cardParser.ts",
    "features/chat/cards/CardView.tsx",
    "features/chat/cards/defaultCardRenderers.ts",
    "features/chat/cards/index.ts",
    "features/chat/markdown/markdownParser.ts",
    "features/chat/markdown/voiceStylePrompt.ts",
  ];

  for (const rel of tsFiles) {
    const srcPath = join(SRC_NEXT, rel);
    const source = readFileSync(srcPath, "utf8");
    const isTsx = rel.endsWith(".tsx");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        jsx: isTsx ? ts.JsxEmit.ReactJSX : ts.JsxEmit.Preserve,
      },
      fileName: srcPath,
    });

    const rewritten = outputText.replace(
      /(from\s+["'])(\.\.?\/[^"']+)(["'])/g,
      (_m, p1, spec, p3) => {
        if (spec.endsWith("core/registry") || spec.endsWith("shared/icons")) {
          return `${p1}${spec}/index.mjs${p3}`;
        }
        return `${p1}${spec.endsWith(".mjs") ? spec : `${spec}.mjs`}${p3}`;
      },
    );

    const outPath = join(compileDir, rel.replace(/\.(ts|tsx)$/, ".mjs"));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, rewritten, "utf8");
  }

  // 为 Vite `import.meta.glob` 资产模块提供 Node 测试替身
  const iconsShimPath = join(compileDir, "shared/icons/index.mjs");
  mkdirSync(dirname(iconsShimPath), { recursive: true });
  writeFileSync(
    iconsShimPath,
    `export const SOLAR_SHAPES = { "info-circle-linear": null, "magic-stick-2-linear": null, "bell-linear": null, "bug-linear": null, "shield-check-linear": null, "documents-linear": null, "check-circle-linear": null, "history-linear": null, "book-linear": null, "bill-list-linear": null };
export const SOLAR_ICON_MAPPING = {};
export function SolarIcon() { return null; }
export function hasIcon3d(name) { return name === "bulb" || name === "rocket"; }
export function getIcon3dUrl(name) { return "/assets/" + name + ".webp"; }
`,
    "utf8",
  );

  const registryMod = await import(
    pathToFileURL(join(compileDir, "core/registry/index.mjs")).href
  );
  const cardsMod = await import(
    pathToFileURL(join(compileDir, "features/chat/cards/index.mjs")).href
  );
  const markdownParser = await import(
    pathToFileURL(join(compileDir, "features/chat/markdown/markdownParser.mjs")).href
  );
  const voiceStylePrompt = await import(
    pathToFileURL(join(compileDir, "features/chat/markdown/voiceStylePrompt.mjs")).href
  );

  return {
    registryMod,
    cardsMod,
    markdownParser,
    voiceStylePrompt,
    cleanup: () => rmSync(compileDir, { recursive: true, force: true }),
  };
}

test("7 类围栏卡片 + 5 种 Callout 精确解析", async (t) => {
  const mods = await loadChatModules();
  t.after(mods.cleanup);
  const { parseCardFence } = mods.cardsMod;
  const { parseMarkdown } = mods.markdownParser;

  // 1. summary
  const summary = parseCardFence(
    "ol-summary",
    "title: 架构重构\nmeta: Phase 2\ndesc: 完成 **微内核** 与卡片管线\ntags: React, TypeScript, Vite\nicon: rocket",
  );
  assert.equal(summary.ok, true);
  assert.equal(summary.kind, "summary");
  assert.equal(summary.data.title, "架构重构");
  assert.deepEqual(summary.data.tags, ["React", "TypeScript", "Vite"]);

  // 2. kpi
  const kpi = parseCardFence(
    "ol-kpi",
    "单测通过率 | 100% | 零回归 | good | check\n构建耗时 | 995ms | Vite 8 | accent",
  );
  assert.equal(kpi.ok, true);
  assert.equal(kpi.kind, "kpi");
  assert.equal(kpi.data.length, 2);
  assert.equal(kpi.data[0].accent, "good");

  // 3. cards (块式 + 行式)
  const cards = parseCardFence(
    "ol-cards",
    "- title: OpenLumind\n  badges: 核心, 稳定\n  desc: 纯源码前端\n  url: https://example.com/docs\n  icon: book",
  );
  assert.equal(cards.ok, true);
  assert.equal(cards.kind, "cards");
  assert.equal(cards.data[0].url, "https://example.com/docs");
  assert.deepEqual(cards.data[0].badges, ["核心", "稳定"]);

  // 4. spec
  const spec = parseCardFence(
    "ol-spec",
    "title: 构建环境\nbadge: v1.2\nNode | >= 20\nTypeScript | 6.0.3",
  );
  assert.equal(spec.ok, true);
  assert.equal(spec.kind, "spec");
  assert.equal(spec.data.rows.length, 2);

  // 5. compare
  const compare = parseCardFence(
    "ol-compare",
    "[方案 A | 推荐]\n- 纯源码\n- 零注入\n[方案 B]\n- 运行时补丁",
  );
  assert.equal(compare.ok, true);
  assert.equal(compare.kind, "compare");
  assert.equal(compare.data.columns.length, 2);
  assert.equal(compare.data.columns[0].recommended, true);

  // 6. steps
  const steps = parseCardFence(
    "ol-steps",
    "done | 解析 AST | 10ms | 完成\nactive | 渲染卡片 | 进行中",
  );
  assert.equal(steps.ok, true);
  assert.equal(steps.kind, "steps");
  assert.equal(steps.data[1].status, "active");

  // 7. check
  const check = parseCardFence(
    "ol-check",
    "pass | 类型检查 | 0 错误\nwarn | 包体积 | 正常\nfail | 越界引用 | 已阻断\nskip | E2E | 离线跳过",
  );
  assert.equal(check.ok, true);
  assert.equal(check.kind, "check");
  assert.equal(check.data.length, 4);

  // 8. 5 种 Callout
  const mdCallouts = [
    "> [!NOTE]\n> 说明正文",
    "> [!TIP] 自定义提示\n> 提示正文",
    "> [!IMPORTANT]\n> 重要正文",
    "> [!WARNING]\n> 警告正文",
    "> [!CAUTION]\n> 警示正文",
  ].join("\n\n");
  const blocks = parseMarkdown(mdCallouts);
  const kinds = blocks.filter((b) => b.type === "callout").map((b) => b.data.kind);
  assert.deepEqual(kinds, ["note", "tip", "important", "warning", "caution"]);
  assert.equal(blocks[1].data.title, "自定义提示");
  assert.equal(blocks[1].data.customTitle, true);
});

test("流式防闪烁：未闭合围栏在 streaming=true 时跳过卡片化，闭合后立即恢复", async (t) => {
  const mods = await loadChatModules();
  t.after(mods.cleanup);
  const { parseCardFence } = mods.cardsMod;
  const { parseMarkdown } = mods.markdownParser;

  const partialFence = "```ol-kpi\n延迟 | 12ms | P99 | good";
  const streamBlocks = parseMarkdown(partialFence, { isStreaming: true });
  assert.equal(streamBlocks.length, 1);
  assert.equal(streamBlocks[0].type, "code");
  assert.equal(streamBlocks[0].streaming, true);
  assert.equal(streamBlocks[0].closed, false);

  const directUnclosed = parseCardFence("ol-kpi", "延迟 | 12ms", {
    streaming: true,
    closed: false,
  });
  assert.equal(directUnclosed.ok, false);
  assert.equal(directUnclosed.reason, "streaming_unclosed");

  const closedFence = `${partialFence}\n\`\`\``;
  const settledBlocks = parseMarkdown(closedFence, { isStreaming: true });
  assert.equal(settledBlocks.length, 1);
  assert.equal(settledBlocks[0].type, "card");
  assert.equal(settledBlocks[0].fenceType, "kpi");
});

test("XSS 协议消毒与畸形块优雅降级", async (t) => {
  const mods = await loadChatModules();
  t.after(mods.cleanup);
  const { parseCardFence, sanitizeHref } = mods.cardsMod;
  const { parseInlines, parseMarkdown } = mods.markdownParser;

  // 危险协议拦截
  assert.equal(sanitizeHref("javascript:alert(1)"), null);
  assert.equal(sanitizeHref("vbscript:msgbox(1)"), null);
  assert.equal(sanitizeHref("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(sanitizeHref("java\tscript:alert(1)"), null);
  assert.equal(sanitizeHref("//evil.example.com/phish"), null);

  // 安全协议放行
  assert.equal(sanitizeHref("https://openlumind.dev/docs"), "https://openlumind.dev/docs");
  assert.equal(sanitizeHref("mailto:dev@openlumind.dev"), "mailto:dev@openlumind.dev");
  assert.equal(sanitizeHref("./guide.md"), "./guide.md");

  // 行内链接剥离危险协议但保留文本
  const inlines = parseInlines("点击 [恶意链接](javascript:alert(1)) 与 [安全链接](https://example.com)");
  const links = inlines.filter((n) => n.type === "link");
  assert.equal(links.length, 1);
  assert.equal(links[0].href, "https://example.com");

  // cards 卡片中危险 URL 被清空
  const cardsWithXss = parseCardFence(
    "ol-cards",
    "- title: 恶意条目\n  url: javascript:alert(1)",
  );
  assert.equal(cardsWithXss.ok, true);
  assert.equal(cardsWithXss.data[0].url, "");

  // 畸形卡片退回普通代码块，绝不抛异常
  const malformedCompare = parseCardFence("ol-compare", "[只有一列]\n- 缺少第二列");
  assert.equal(malformedCompare.ok, false);
  assert.equal(malformedCompare.reason, "malformed");
  assert.equal(malformedCompare.fallbackCode.lang, "ol-compare");

  const mdFallback = parseMarkdown("```ol-compare\n[只有一列]\n- 单列\n```");
  assert.equal(mdFallback.length, 1);
  assert.equal(mdFallback[0].type, "code");

  // 超深嵌套 JSON 防护
  let deepJson = '{"a":1}';
  for (let i = 0; i < 20; i += 1) {
    deepJson = `{"nested":${deepJson}}`;
  }
  const deepRes = parseCardFence("ol-summary", deepJson);
  assert.equal(deepRes.ok, false);
  assert.equal(deepRes.reason, "depth_exceeded");
});

test("微内核卡片注册表：8 类默认注册 + 第 9 类扩展与热卸载", async (t) => {
  const mods = await loadChatModules();
  t.after(mods.cleanup);
  const { ContributionRegistry } = mods.registryMod;
  const { registerDefaultCardRenderers, resolveCardRenderer } = mods.cardsMod;

  const registry = new ContributionRegistry();
  const defaultsDisposable = registerDefaultCardRenderers(registry);

  assert.equal(registry.size, 8);
  for (const kind of ["summary", "kpi", "cards", "spec", "compare", "steps", "check", "callout"]) {
    assert.ok(resolveCardRenderer(registry, kind), `missing default renderer for ${kind}`);
  }

  // 注册第 9 类卡片（如 timeline）
  const customDisposable = registry.register({
    id: "custom.card.timeline",
    fenceType: "timeline",
    priority: 10,
    render: (ctx) => ({ type: "custom-timeline", raw: ctx.raw }),
  });
  assert.equal(registry.size, 9);
  const resolvedCustom = resolveCardRenderer(registry, "timeline");
  assert.ok(resolvedCustom);
  assert.deepEqual(resolvedCustom.render({ raw: "2026 | Launch" }), {
    type: "custom-timeline",
    raw: "2026 | Launch",
  });

  // 热卸载第 9 类与默认渲染器
  customDisposable.dispose();
  assert.equal(registry.size, 8);
  assert.equal(resolveCardRenderer(registry, "timeline"), undefined);

  defaultsDisposable.dispose();
  assert.equal(registry.size, 0);
});

test("voiceStylePrompt：natural/playful 仅控语气，绝不压制 Markdown 分层排版", async (t) => {
  const mods = await loadChatModules();
  t.after(mods.cleanup);
  const { buildVoiceStylePrompt, findVoiceSuppressionViolations } = mods.voiceStylePrompt;

  for (const style of ["default", "professional", "natural", "playful"]) {
    const prompt = buildVoiceStylePrompt(style);
    assert.deepEqual(
      findVoiceSuppressionViolations(prompt),
      [],
      `${style} 不得包含压制 Markdown 的禁止短语`,
    );
  }

  const natural = buildVoiceStylePrompt("natural");
  const playful = buildVoiceStylePrompt("playful");
  assert.match(natural, /Markdown layering contract/i);
  assert.match(playful, /Markdown layering contract/i);
  assert.match(natural, /real person face to face/i);
  assert.match(playful, /sense of humor/i);
});

test("静态守卫：零 dangerouslySetInnerHTML、零硬编码 hex 色值、零跨 feature 导入、纯解析脱离 React", () => {
  const targetDirs = [
    join(SRC_NEXT, "features/chat/cards"),
    join(SRC_NEXT, "features/chat/markdown"),
  ];
  const pureParserFiles = new Set([
    "cardParser.ts",
    "markdownParser.ts",
    "voiceStylePrompt.ts",
  ]);

  const files = [];
  for (const dir of targetDirs) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx"))) {
        files.push(join(dir, entry.name));
      }
    }
  }
  assert.ok(files.length >= 8, "expected cards + markdown source files");

  for (const filePath of files) {
    const text = readFileSync(filePath, "utf8");
    const codeOnly = text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "");
    const base = filePath.split("/").pop();

    assert.doesNotMatch(codeOnly, /dangerouslySetInnerHTML/, `${base} 禁止 dangerouslySetInnerHTML`);
    assert.doesNotMatch(codeOnly, /#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b/, `${base} 禁止硬编码 hex 色值`);
    assert.doesNotMatch(codeOnly, /@tauri-apps\//, `${base} 禁止直连 @tauri-apps/*`);
    assert.doesNotMatch(codeOnly, /from\s+["'][^"']*features\/(?!chat\/)/, `${base} 禁止跨 feature 导入`);

    if (pureParserFiles.has(base)) {
      assert.doesNotMatch(codeOnly, /from\s+["']react["']/, `${base} 纯解析模块必须脱离 React`);
    }
  }
});
