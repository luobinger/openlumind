import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useScroll, useTransform } from "framer-motion";
import {
  ArrowRight,
  Bot,
  Check,
  Command,
  Cpu,
  FileCode2,
  FolderOpen,
  Lock,
  Play,
  RotateCcw,
  Send,
  Sparkles,
  Terminal,
  Zap,
} from "lucide-react";
import { MagneticButton } from "../components/magnetic-button";

export type IdeMode = "Ask" | "Plan" | "Edit";

type FileEntry = {
  path: string;
  name: string;
  lang: string;
  lines: { num: string; code: string; highlight?: boolean }[];
};

const workspaceFiles: FileEntry[] = [
  {
    path: "src/agent.ts",
    name: "agent.ts",
    lang: "TypeScript",
    lines: [
      { num: "01", code: 'import { buildContext } from "./gateway/budget";' },
      { num: "02", code: 'import { resolveVaultKey } from "./tauri/vault";' },
      { num: "03", code: "" },
      { num: "04", code: "export async function runAgent(prompt: string) {" },
      {
        num: "05",
        code: "  const ctx = await buildContext({ prompt, tools: 144 });",
        highlight: true,
      },
      {
        num: "06",
        code: '  const token = await resolveVaultKey("model"); // 0600',
      },
      {
        num: "07",
        code: "  return ctx.model.stream({ messages: ctx.messages, auth: token });",
        highlight: true,
      },
      { num: "08", code: "}" },
    ],
  },
  {
    path: "src/gateway/budget.ts",
    name: "budget.ts",
    lang: "TypeScript",
    lines: [
      { num: "01", code: "export const GATEWAY_PORT = 8787;" },
      { num: "02", code: "export const MAX_PAYLOAD_GUARD = 413;" },
      { num: "03", code: "" },
      { num: "04", code: "export function enforceContextBudget(bundle: ContextBundle) {" },
      {
        num: "05",
        code: "  const dedupedSkills = deduplicateSkills(bundle.skills, bundle.mode);",
        highlight: true,
      },
      {
        num: "06",
        code: "  if (bundle.tokens > bundle.limit) return compactHistory(bundle);",
      },
      { num: "07", code: "  return { ...bundle, skills: dedupedSkills, tools: 144 };" },
      { num: "08", code: "}" },
    ],
  },
  {
    path: "src-tauri/secret_vault.rs",
    name: "secret_vault.rs",
    lang: "Rust",
    lines: [
      { num: "01", code: "#[tauri::command]" },
      { num: "02", code: "pub async fn secret_vault_set(id: String, raw: Zeroizing<String>) -> Result<()> {" },
      {
        num: "03",
        code: "    keychain::store_item(&id, &raw)?; // macOS Security Framework",
        highlight: true,
      },
      {
        num: "04",
        code: "    write_atomic_index(&id, 0o600)?;  // owner-only permissions",
        highlight: true,
      },
      { num: "05", code: '    Ok(()) // UI receives masked "••••••••（已保存）"' },
      { num: "06", code: "}" },
    ],
  },
  {
    path: "tests/agent.test.ts",
    name: "agent.test.ts",
    lang: "TypeScript",
    lines: [
      { num: "01", code: 'import { describe, it, expect } from "vitest";' },
      { num: "02", code: 'describe("OpenLumind v1.0.0 baseline", () => {' },
      { num: "03", code: '  it("enforces 0600 vault & local tool execution", async () => {' },
      { num: "04", code: "    const report = await runOfflineAudit();" },
      { num: "05", code: "    expect(report.nodeTests).toBe(3974);", highlight: true },
      { num: "06", code: "    expect(report.rustTests).toBe(688);", highlight: true },
      { num: "07", code: "  });" },
      { num: "08", code: "});" },
    ],
  },
];

type ModeConfig = {
  badge: string;
  toolTrace: string[];
  prompts: {
    label: string;
    answer: string;
    file: string;
    proposesPatch?: boolean;
  }[];
};

const modeConfigs: Record<IdeMode, ModeConfig> = {
  Ask: {
    badge: "只读探索 · 理解代码库",
    toolTrace: ["read_file(src/agent.ts)", "context_budget(4.1k/128k)", "local_knowledge.hit(3)"],
    prompts: [
      {
        label: "runAgent 的上下文是怎么装配的？",
        file: "src/agent.ts",
        answer:
          "runAgent 会先通过随包本地大脑网关 (:8787) 调用 buildContext：按当前模式去重注入本地技能与 144 项本机工具表，完成上下文预算裁剪后，直连你在设置里填写的云端模型。搜索与普通网页访问由桌面端直接出公网。",
      },
      {
        label: "密钥保存在哪里，会离开本机吗？",
        file: "src-tauri/secret_vault.rs",
        answer:
          "凭据由 Tauri Rust 命令写入 macOS Keychain，本地索引以原子 0600 权限保存。界面只回显「••••••••（已保存）」，拉取模型时由本地网关回注册表取真 key 直发你配置的端点，OpenLumind 不托管任何账号。",
      },
    ],
  },
  Plan: {
    badge: "任务规划 · 先审阅后动手",
    toolTrace: ["scan_workspace(src/)", "analyze_callgraph(runAgent)", "plan.steps(3)"],
    prompts: [
      {
        label: "给 runAgent 增加指数退避重试与 413 保护",
        file: "src/gateway/budget.ts",
        answer:
          "执行计划已生成（3 步）：\n① 读取 src/agent.ts 与 src/gateway/budget.ts 确认流式边界；\n② 在调用层加入 3 次指数退避重试，并在触达 413 硬线前自动压缩对话历史；\n③ 在 tests/agent.test.ts 补充网络抖动恢复测试。确认后切换 Edit 即可动手。",
      },
      {
        label: "拆分 3 路 Subagent 并行体检仓库",
        file: "tests/agent.test.ts",
        answer:
          "已规划 3 路只读并发子代理：\n• Subagent-A：扫描无外部引用的历史导出\n• Subagent-B：校验 Git 冲突标记与快照一致性\n• Subagent-C：审查悬空软链与数组边界\n结果全部在本机汇总后再交给你逐条核准。",
      },
    ],
  },
  Edit: {
    badge: "本机执行 · Inline Diff 确认",
    toolTrace: ["read_file(src/agent.ts)", "diff.prepare(+3/-1)", "local_fs.ready"],
    prompts: [
      {
        label: "给 model.stream 加上指数退避重试与超时保护",
        file: "src/agent.ts",
        proposesPatch: true,
        answer:
          "已在 src/agent.ts 第 7 行生成增量补丁：加入 withRetry({ maxAttempts: 3 }) 与 AbortSignal.timeout(45_000)。点击左侧代码面板的「应用补丁」即可在当前工作区实时体验落盘与回归通过！",
      },
      {
        label: "运行本机验收测试确认基线状态",
        file: "tests/agent.test.ts",
        answer:
          "已在本机终端执行验证队列：\n✓ npm test: 3,974 / 3,974 passed\n✓ cargo test: 688 passed (0 failed)\n✓ recon offline: 97 files / 435 checks green\n当前工作区完全符合 v1.0.0 完整基线。",
      },
    ],
  },
};

function generateCustomReply(input: string): { reply: string; targetFile: string } {
  const q = input.toLowerCase();
  if (q.includes("docker") || q.includes("后台") || q.includes("启动")) {
    return {
      targetFile: "src/gateway/budget.ts",
      reply:
        "不需要 Docker，也不需要另起后台服务。OpenLumind.app 启动时自动拉起随包本地大脑网关 (localhost:8787)，关闭主窗口隐藏到后台保活，Cmd+Q 退出时自动回收所有子进程。",
    };
  }
  if (q.includes("密钥") || q.includes("key") || q.includes("安全") || q.includes("隐私")) {
    return {
      targetFile: "src-tauri/secret_vault.rs",
      reply:
        "API Key 存于 macOS Keychain 与 0600 权限本机索引，界面绝不回显明文。文件读写、终端命令和浏览器桥接均在你的 Mac 本机运行，不托管账号、不中转代码。",
    };
  }
  if (q.includes("模型") || q.includes("openai") || q.includes("claude") || q.includes("api")) {
    return {
      targetFile: "src/agent.ts",
      reply:
        "完全自选云端模型：支持填入 OpenAI Responses / Chat、Anthropic、xAI 及任意自定义兼容接口与密钥，随包网关负责统一协议翻译与上下文预算。",
    };
  }
  return {
    targetFile: "src/agent.ts",
    reply: `已在本机上下文中解析「${input}」：本地网关已注入 144 项本机工具与当前工作区文件。你可以切换 Ask / Plan / Edit，或按 ⌘K 直接体验更多实时演练。`,
  };
}

function IdeWorkbench({
  mode,
  onModeChange,
}: {
  mode: IdeMode;
  onModeChange: (m: IdeMode) => void;
}) {
  const [selectedFile, setSelectedFile] = useState("src/agent.ts");
  const [activePromptIdx, setActivePromptIdx] = useState<number | null>(0);
  const [customQuery, setCustomQuery] = useState("");
  const [fullAnswer, setFullAnswer] = useState(modeConfigs.Ask.prompts[0].answer);
  const [typed, setTyped] = useState(modeConfigs.Ask.prompts[0].answer);
  const [patchProposed, setPatchProposed] = useState(false);
  const [patchApplied, setPatchApplied] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [tokenCount, setTokenCount] = useState(4120);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: containerRef,
    offset: ["start end", "center center"],
  });
  const yParallax = useTransform(scrollYProgress, [0, 1], [34, 0]);
  const scaleParallax = useTransform(scrollYProgress, [0, 1], [0.965, 1]);

  const triggerPreset = (nextMode: IdeMode, idx: number) => {
    const preset = modeConfigs[nextMode].prompts[idx];
    if (!preset) return;
    setActivePromptIdx(idx);
    setSelectedFile(preset.file);
    setFullAnswer(preset.answer);
    setPatchProposed(Boolean(preset.proposesPatch));
    setPatchApplied(false);
    setTokenCount(nextMode === "Edit" ? 6480 : nextMode === "Plan" ? 5290 : 4120);
  };

  useEffect(() => {
    triggerPreset(mode, 0);
  }, [mode]);

  useEffect(() => {
    if (!fullAnswer) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) {
      setTyped(fullAnswer);
      setIsStreaming(false);
      return;
    }
    setIsStreaming(true);
    setTyped("");
    let i = 0;
    const timer = window.setInterval(() => {
      i += 2;
      setTyped(fullAnswer.slice(0, i));
      if (i >= fullAnswer.length) {
        window.clearInterval(timer);
        setIsStreaming(false);
      }
    }, 14);
    return () => window.clearInterval(timer);
  }, [fullAnswer]);

  const handleCustomSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = customQuery.trim();
    if (!trimmed) return;
    const { reply, targetFile } = generateCustomReply(trimmed);
    setActivePromptIdx(null);
    setSelectedFile(targetFile);
    setPatchProposed(false);
    setFullAnswer(reply);
    setTokenCount((t) => Math.min(18400, t + 640));
    setCustomQuery("");
  };

  const currentFile = workspaceFiles.find((f) => f.path === selectedFile) ?? workspaceFiles[0];
  const cfg = modeConfigs[mode];

  return (
    <motion.div
      id="workbench"
      ref={containerRef}
      style={{ y: yParallax, scale: scaleParallax }}
      className="scroll-mt-28"
    >
      <div className="liquid-glass relative overflow-hidden rounded-[28px] shadow-[inset_0_1.5px_0_rgba(255,255,255,0.98),0_36px_90px_-28px_rgba(12,50,40,0.20),0_4px_16px_rgba(12,50,40,0.06)]">
        {/* macOS Tahoe Liquid Glass Window Chrome */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0c1a16]/[0.07] bg-white/55 px-5 py-3.5 backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5" aria-hidden="true">
              <span className="h-3 w-3 rounded-full bg-[#ff5f57] shadow-[inset_0_1px_1px_rgba(255,255,255,0.45)]" />
              <span className="h-3 w-3 rounded-full bg-[#febc2e] shadow-[inset_0_1px_1px_rgba(255,255,255,0.45)]" />
              <span className="h-3 w-3 rounded-full bg-[#28c840] shadow-[inset_0_1px_1px_rgba(255,255,255,0.45)]" />
            </div>
            <div className="hidden h-4 w-px bg-[#0c1a16]/10 sm:block" aria-hidden="true" />
            <div className="flex items-center gap-2 font-mono text-xs text-[#506660]">
              <FolderOpen className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span className="font-semibold text-[#0c1a16]">openlumind</span>
              <span className="opacity-40">/</span>
              <span className="font-medium text-accent">{currentFile.path}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#0f9678]/20 bg-[#0f9678]/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-[#08634e]">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#10b981]" />
              GATEWAY :8787
            </span>
            <span className="hidden items-center gap-1.5 rounded-full border border-[#0c1a16]/10 bg-white/75 px-2.5 py-1 font-mono text-[10px] font-medium text-[#425a53] sm:inline-flex">
              <Lock className="h-3 w-3 text-primary" aria-hidden="true" />
              KEYCHAIN + 0600
            </span>
            <span className="hidden items-center gap-1.5 rounded-full border border-[#0c1a16]/10 bg-white/75 px-2.5 py-1 font-mono text-[10px] font-medium text-[#425a53] md:inline-flex">
              <Cpu className="h-3 w-3 text-primary" aria-hidden="true" />
              144 TOOLS
            </span>
          </div>
        </div>

        {/* 3-Column Light Translucent IDE */}
        <div className="grid grid-cols-1 lg:grid-cols-[198px_minmax(0,1.15fr)_minmax(0,1fr)]">
          {/* Frosted Vibrancy Sidebar */}
          <aside className="hidden border-r border-[#0c1a16]/[0.07] bg-white/35 p-3.5 backdrop-blur-2xl lg:flex lg:flex-col">
            <div className="mb-2.5 flex items-center justify-between px-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#647b74]">
                Workspace
              </span>
              <span className="font-mono text-[10px] font-semibold text-primary">macOS</span>
            </div>
            <ul className="space-y-1">
              {workspaceFiles.map((file) => {
                const isSelected = file.path === selectedFile;
                return (
                  <li key={file.path}>
                    <button
                      type="button"
                      onClick={() => setSelectedFile(file.path)}
                      className={`relative flex w-full cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-left font-mono text-xs transition-colors ${
                        isSelected
                          ? "font-semibold text-[#064e3e]"
                          : "text-[#506660] hover:bg-white/55 hover:text-[#0c1a16]"
                      }`}
                    >
                      {isSelected && (
                        <motion.span
                          layoutId="ide-file-pill"
                          transition={{ type: "spring", stiffness: 400, damping: 32 }}
                          className="absolute inset-0 z-0 rounded-xl border border-white/95 bg-white/95 shadow-[0_6px_16px_-6px_rgba(12,50,40,0.16)]"
                        />
                      )}
                      <FileCode2
                        className={`relative z-10 h-3.5 w-3.5 shrink-0 ${
                          isSelected ? "text-primary" : "text-[#7a928b]"
                        }`}
                        aria-hidden="true"
                      />
                      <span className="relative z-10 truncate">{file.name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className="frosted-well mt-auto rounded-2xl p-3">
              <div className="flex items-center justify-between font-mono text-[10px] text-[#506660]">
                <span>上下文预算</span>
                <span className="font-semibold text-accent">
                  {Math.round((tokenCount / 128000) * 100)}%
                </span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#0c1a16]/[0.08]">
                <motion.div
                  animate={{ width: `${Math.min(100, Math.max(10, (tokenCount / 28000) * 100))}%` }}
                  transition={{ type: "spring", stiffness: 160, damping: 22 }}
                  className="h-full rounded-full bg-gradient-to-r from-[#0f9678] to-[#34d3a4]"
                />
              </div>
              <p className="mt-2 font-mono text-[10px] text-[#647b74]">
                {tokenCount.toLocaleString()} / 128,000 tok
              </p>
            </div>
          </aside>

          {/* Clean Luminous Code Pane */}
          <div className="flex min-w-0 flex-col border-b border-[#0c1a16]/[0.07] bg-white/75 lg:border-b-0 lg:border-r">
            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[#0c1a16]/[0.06] bg-white/50 px-3.5 py-2.5 lg:justify-between">
              <div className="flex items-center gap-1.5">
                {workspaceFiles.map((file) => {
                  const isSelected = file.path === selectedFile;
                  return (
                    <button
                      key={file.path}
                      type="button"
                      onClick={() => setSelectedFile(file.path)}
                      className={`shrink-0 cursor-pointer rounded-lg px-2.5 py-1 font-mono text-[11px] transition-all ${
                        isSelected
                          ? "bg-[#0f9678]/12 font-semibold text-[#064e3e]"
                          : "text-[#5c726b] hover:bg-black/[0.04] hover:text-[#0c1a16]"
                      }`}
                    >
                      {file.name}
                    </button>
                  );
                })}
              </div>
              <span className="hidden shrink-0 font-mono text-[10px] font-medium text-[#6b817a] sm:inline">
                {currentFile.lang}
              </span>
            </div>

            <div className="code-scroll flex-1 overflow-x-auto p-4 font-mono text-[12px] leading-6">
              <AnimatePresence mode="wait">
                <motion.div
                  key={currentFile.path}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.22 }}
                >
                  {currentFile.lines.map((line) => {
                    const showDiffHere =
                      patchProposed && currentFile.path === "src/agent.ts" && line.num === "07";
                    if (showDiffHere && !patchApplied) {
                      return (
                        <motion.div
                          key="diff-pending"
                          initial={{ opacity: 0, scale: 0.98 }}
                          animate={{ opacity: 1, scale: 1 }}
                          className="my-2 overflow-hidden rounded-2xl border border-[#0f9678]/30 bg-[#f1fbf7] shadow-[0_10px_28px_-14px_rgba(15,150,120,0.3)]"
                        >
                          <div className="flex items-center justify-between border-b border-[#0f9678]/15 bg-[#0f9678]/10 px-3.5 py-2 text-[11px]">
                            <span className="flex items-center gap-1.5 font-semibold text-[#065241]">
                              <Sparkles className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                              Agent 提议补丁 · src/agent.ts:07
                            </span>
                            <button
                              type="button"
                              onClick={() => setPatchApplied(true)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-gradient-to-b from-[#13ad8a] to-[#0c8569] px-3 py-1 font-sans text-[11px] font-semibold text-white shadow-sm transition-transform hover:scale-105 active:scale-95"
                            >
                              <Check className="h-3 w-3" />
                              应用补丁
                            </button>
                          </div>
                          <div className="bg-rose-500/[0.08] px-3.5 py-1 text-rose-700 line-through">
                            - return ctx.model.stream({"{ messages: ctx.messages, auth: token }"});
                          </div>
                          <div className="bg-emerald-500/[0.12] px-3.5 py-1 text-[#065241]">
                            + return withRetry(() =&gt; ctx.model.stream({"{ messages: ctx.messages, auth: token,"}
                          </div>
                          <div className="bg-emerald-500/[0.12] px-3.5 py-1 text-[#065241]">
                            + &nbsp;&nbsp;signal: AbortSignal.timeout(45_000) {"}"}), {"{ maxAttempts: 3 }"});
                          </div>
                        </motion.div>
                      );
                    }

                    if (showDiffHere && patchApplied) {
                      return (
                        <motion.div
                          key="diff-applied"
                          initial={{ opacity: 0, scale: 0.97 }}
                          animate={{ opacity: 1, scale: 1 }}
                          className="my-1.5 rounded-2xl border border-[#0f9678]/35 bg-[#e8faf3] px-3 py-2"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[#065241]">
                            <span className="flex items-center gap-1.5">
                              <Check className="h-3.5 w-3.5 text-primary" />
                              已写入本机工作区 · vitest 3,974 / 3,974 通过
                            </span>
                            <button
                              type="button"
                              onClick={() => setPatchApplied(false)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-[#0c1a16]/12 bg-white/80 px-2.5 py-0.5 text-[10px] text-[#455c55] hover:text-[#0c1a16]"
                            >
                              <RotateCcw className="h-2.5 w-2.5" />
                              撤销
                            </button>
                          </div>
                          <div className="mt-1 text-[#065241]">
                            <span className="mr-3 select-none text-[#0f9678]/60">07</span>
                            return withRetry(() =&gt; ctx.model.stream({"{ ...ctx, signal: AbortSignal.timeout(45_000) }"}));
                          </div>
                        </motion.div>
                      );
                    }

                    return (
                      <div
                        key={line.num}
                        className={`flex rounded-lg px-2 ${
                          line.highlight ? "bg-[#0f9678]/[0.08]" : ""
                        }`}
                      >
                        <span className="mr-4 w-5 shrink-0 select-none text-right text-[#8aa199]">
                          {line.num}
                        </span>
                        <span className="whitespace-pre text-[#162924]">{line.code || " "}</span>
                      </div>
                    );
                  })}
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#0c1a16]/[0.06] bg-white/55 px-4 py-2.5 font-mono text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                {cfg.toolTrace.map((trace) => (
                  <span
                    key={trace}
                    className="rounded-full border border-[#0c1a16]/[0.08] bg-white/80 px-2.5 py-0.5 text-[10px] text-[#4c625b]"
                  >
                    {trace}
                  </span>
                ))}
              </div>
              <span className="flex items-center gap-1 text-[10px] font-semibold text-accent">
                <Zap className="h-3 w-3" aria-hidden="true" />
                11ms local IPC
              </span>
            </div>
          </div>

          {/* Right Pane: Frosted Glass Agent Drawer */}
          <div className="flex min-w-0 flex-col bg-white/45 p-4 backdrop-blur-xl">
            <div className="flex items-center justify-between gap-2 border-b border-[#0c1a16]/[0.07] pb-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#13ad8a] to-[#0a7a60] text-white shadow-[0_6px_14px_-4px_rgba(15,150,120,0.45)]">
                  <Bot className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-xs font-bold text-[#0c1a16]">OpenLumind Agent</p>
                  <p className="font-mono text-[10px] font-medium text-accent">{cfg.badge}</p>
                </div>
              </div>

              {/* Sliding Liquid Glass Mode Switcher */}
              <div
                role="tablist"
                aria-label="Agent 模式"
                className="frosted-well flex items-center gap-0.5 rounded-full p-0.5"
              >
                {(["Ask", "Plan", "Edit"] as IdeMode[]).map((item) => (
                  <button
                    key={item}
                    type="button"
                    role="tab"
                    aria-selected={mode === item}
                    onClick={() => onModeChange(item)}
                    className={`relative cursor-pointer rounded-full px-3 py-1 font-mono text-[11px] font-semibold transition-colors ${
                      mode === item ? "text-[#064e3e]" : "text-[#5c726b] hover:text-[#0c1a16]"
                    }`}
                  >
                    {mode === item && (
                      <motion.span
                        layoutId="ide-mode-pill"
                        transition={{ type: "spring", stiffness: 420, damping: 30 }}
                        className="absolute inset-0 z-0 rounded-full border border-white bg-white shadow-[0_4px_12px_-3px_rgba(10,48,38,0.18)]"
                      />
                    )}
                    <span className="relative z-10">{item}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Preset Prompts */}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {cfg.prompts.map((item, idx) => {
                const isSelected = activePromptIdx === idx;
                return (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => triggerPreset(mode, idx)}
                    className={`cursor-pointer rounded-xl border px-3 py-1.5 text-left text-[11px] font-medium leading-snug transition-all ${
                      isSelected
                        ? "border-primary/40 bg-white/95 text-[#064e3e] shadow-[0_6px_18px_-8px_rgba(15,150,120,0.3)]"
                        : "border-[#0c1a16]/[0.08] bg-white/50 text-[#4f655f] hover:border-primary/30 hover:bg-white/85 hover:text-[#0c1a16]"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>

            {/* Streaming Output Bubble */}
            <div className="code-scroll mt-3 min-h-[145px] flex-1 overflow-y-auto rounded-2xl border border-white/85 bg-white/75 p-3.5 shadow-[inset_0_1px_2px_rgba(10,36,29,0.03)]">
              <div className="mb-2 flex items-center justify-between font-mono text-[10px]">
                <span className="flex items-center gap-1.5 font-semibold text-accent">
                  <span
                    className={`h-1.5 w-1.5 rounded-full bg-primary ${
                      isStreaming ? "animate-ping" : ""
                    }`}
                  />
                  {isStreaming ? "STREAMING..." : "RESPONSE READY"}
                </span>
                <span className="text-[#6d837c]">直连用户自定义模型</span>
              </div>
              <p className="whitespace-pre-line font-sans text-xs leading-6 text-[#1a2e28]">
                {typed}
                {isStreaming && (
                  <span
                    className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-sm bg-primary align-middle"
                    aria-hidden="true"
                  />
                )}
              </p>
            </div>

            {/* Interactive Input */}
            <form onSubmit={handleCustomSubmit} className="mt-3">
              <div className="flex items-center gap-2 rounded-full border border-white/90 bg-white/85 px-3.5 py-1.5 shadow-[0_6px_18px_-10px_rgba(12,48,38,0.16)] transition-all focus-within:border-primary/45 focus-within:bg-white">
                <input
                  type="text"
                  value={customQuery}
                  onChange={(e) => setCustomQuery(e.target.value)}
                  placeholder="试着提问：支持什么模型？需要 Docker 吗？"
                  className="w-full bg-transparent py-1 text-xs text-[#0c1a16] placeholder:text-[#7c928b] focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full bg-gradient-to-b from-[#13ad8a] to-[#0b8166] text-white shadow-sm transition-transform hover:scale-105 active:scale-95"
                  aria-label="发送模拟消息"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>

      <p className="mt-3.5 text-center font-mono text-[11px] text-[#60766f]">
        交互工作台 · 可点击切换左侧代码文件、切换 Edit 体验一键应用 Inline Diff，或在右侧直接提问
      </p>
    </motion.div>
  );
}

export function Hero({
  ideMode,
  onIdeModeChange,
  onOpenPalette,
  onOpenFilm,
}: {
  ideMode: IdeMode;
  onIdeModeChange: (m: IdeMode) => void;
  onOpenPalette: () => void;
  onOpenFilm: () => void;
}) {
  const heroRef = useRef<HTMLElement | null>(null);
  const { scrollYProgress } = useScroll({
    target: heroRef,
    offset: ["start start", "end start"],
  });
  const bgY = useTransform(scrollYProgress, [0, 1], ["0%", "16%"]);
  const bgScale = useTransform(scrollYProgress, [0, 1], [1, 1.07]);

  return (
    <section
      ref={heroRef}
      className="relative isolate overflow-hidden pb-16 pt-10 sm:pb-24 sm:pt-16"
    >
      {/* Bespoke Daylight Liquid Glass 3D Artwork with Scroll Parallax */}
      <motion.div
        aria-hidden="true"
        style={{ y: bgY, scale: bgScale }}
        className="pointer-events-none absolute inset-0 -z-10"
      >
        <img
          src="/visuals/light-hero-liquid.jpg"
          alt=""
          className="h-full w-full object-cover object-right-top opacity-90"
        />
        {/* Soft alabaster radial mist keeping typography razor crisp while letting glass shine */}
        <div className="absolute inset-0 bg-[radial-gradient(62%_60%_at_36%_24%,rgba(244,247,246,0.90)_0%,rgba(244,247,246,0.45)_54%,rgba(244,247,246,0.04)_100%)]" />
        <div className="absolute inset-x-0 bottom-0 h-56 bg-gradient-to-t from-[#f4f7f6] via-[#f4f7f6]/75 to-transparent" />
      </motion.div>

      <div className="container-page relative">
        {/* Floating Ambient Glass Badges (Desktop) */}
        <motion.div
          animate={{ y: [0, -8, 0] }}
          transition={{ duration: 5.5, repeat: Infinity, ease: "easeInOut" }}
          className="liquid-pill pointer-events-none absolute left-4 top-8 hidden items-center gap-2 rounded-2xl px-3.5 py-2 xl:flex"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#0f9678]/12 text-primary">
            <Lock className="h-3.5 w-3.5" />
          </span>
          <div className="font-mono text-[10px] leading-tight">
            <p className="font-semibold text-[#0c1a16]">0600 + Keychain</p>
            <p className="text-[#5e746d]">凭据永不离机</p>
          </div>
        </motion.div>

        <motion.div
          animate={{ y: [0, 9, 0] }}
          transition={{ duration: 6.2, repeat: Infinity, ease: "easeInOut", delay: 0.6 }}
          className="liquid-pill pointer-events-none absolute right-4 top-14 hidden items-center gap-2 rounded-2xl px-3.5 py-2 xl:flex"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-[#0f9678]/12 text-primary">
            <Cpu className="h-3.5 w-3.5" />
          </span>
          <div className="font-mono text-[10px] leading-tight">
            <p className="font-semibold text-[#0c1a16]">144 本机工具</p>
            <p className="text-[#5e746d]">随包本地大脑网关</p>
          </div>
        </motion.div>

        {/* Centered Editorial Keynote Copy */}
        <div className="mx-auto max-w-4xl text-center">
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
          >
            <a
              href="#download"
              className="liquid-pill group inline-flex items-center gap-2.5 rounded-full px-4 py-1.5 text-xs transition-all hover:border-primary/35"
            >
              <span className="relative flex h-2 w-2" aria-hidden="true">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#10b981] opacity-65" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[#0f9678]" />
              </span>
              <span className="font-mono text-[11px] font-semibold text-accent">v1.0.0 完整基线</span>
              <span className="h-3 w-px bg-[#0c1a16]/15" aria-hidden="true" />
              <span className="text-[#4a605a] transition-colors group-hover:text-[#0c1a16]">
                macOS 原生桌面应用 · 无需 Docker
              </span>
              <ArrowRight className="h-3 w-3 text-primary transition-transform group-hover:translate-x-0.5" />
            </a>
          </motion.div>

          <motion.h1
            initial={{ opacity: 0, y: 22 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
            className="mt-7 font-display text-[2.45rem] font-extrabold leading-[1.06] tracking-[-0.04em] text-[#0b1915] sm:text-[3.6rem] lg:text-[4.45rem]"
          >
            把 Agent 装进你的 IDE，
            <span className="text-gradient-jade mt-1.5 block">
              把密钥与执行留在你的机器
            </span>
          </motion.h1>

          <motion.p
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-[#4b615b] sm:text-lg"
          >
            OpenLumind 是一款本地优先的 macOS Agent + IDE 桌面工作台。自由接入你自己的云端模型，密钥通过{" "}
            <span className="rounded-md bg-white/80 px-1.5 py-0.5 font-mono text-sm font-semibold text-[#064e3e] shadow-xs">
              Keychain + 0600
            </span>{" "}
            锁在本地；144 项工具直接在你的 Mac 工作区运行。
          </motion.p>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.65, delay: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="mt-9 flex flex-wrap items-center justify-center gap-3.5"
          >
            <MagneticButton href="#download" className="px-7 py-3 text-sm">
              获取 macOS 桌面版
              <ArrowRight
                className="h-4 w-4 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </MagneticButton>
            <MagneticButton variant="glass" onClick={onOpenFilm} className="px-6 py-3 text-sm">
              <Play className="h-3.5 w-3.5 fill-primary text-primary" aria-hidden="true" />
              <span>观看 45s 客户端宣传片</span>
            </MagneticButton>
            <MagneticButton variant="glass" onClick={onOpenPalette} className="px-5 py-3 text-sm">
              <Command className="h-4 w-4 text-primary" aria-hidden="true" />
              <kbd className="rounded-md border border-[#0c1a16]/12 bg-white/85 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-accent">
                ⌘K
              </kbd>
            </MagneticButton>
          </motion.div>
        </div>

        {/* Interactive Light Liquid Glass macOS IDE */}
        <motion.div
          initial={{ opacity: 0, y: 34 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.32, ease: [0.16, 1, 0.3, 1] }}
          className="mt-14 sm:mt-16"
        >
          <IdeWorkbench mode={ideMode} onModeChange={onIdeModeChange} />
        </motion.div>
      </div>
    </section>
  );
}
