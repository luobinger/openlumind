import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AppWindow,
  CheckCircle2,
  Clipboard,
  Cpu,
  Eye,
  EyeOff,
  FileCode2,
  Globe2,
  History,
  KeyRound,
  Lock,
  ShieldCheck,
  SlidersHorizontal,
  Terminal,
  Zap,
} from "lucide-react";
import { SectionHeading } from "./site-header";
import { LiquidGlassCard } from "../components/liquid-glass-card";

const providers = [
  { id: "anthropic", name: "Anthropic", endpoint: "api.anthropic.com/v1/messages", proto: "Messages API" },
  { id: "openai", name: "OpenAI", endpoint: "api.openai.com/v1/responses", proto: "Responses API" },
  { id: "xai", name: "xAI", endpoint: "api.x.ai/v1/responses", proto: "Responses API" },
  { id: "custom", name: "自定义端点", endpoint: "your-gateway.internal/v1", proto: "OpenAI Compat" },
];

const localTools = [
  {
    id: "fs",
    name: "文件读写",
    icon: FileCode2,
    cmd: 'tauri::invoke("workspace_patch", { file: "src/agent.ts" })',
    result: "✓ 写入 142 bytes · 软链与根目录安全校验通过 · 6ms",
  },
  {
    id: "shell",
    name: "终端 Shell",
    icon: Terminal,
    cmd: 'tauri::invoke("exec_local_cmd", { cmd: "npm test" })',
    result: "✓ 3,974 / 3,974 passed · 本机子进程执行 · 11ms IPC",
  },
  {
    id: "browser",
    name: "浏览器桥",
    icon: Globe2,
    cmd: 'bridge::native_host("tab.snapshot", { direct: true })',
    result: "✓ 已连接本机 Chrome 扩展 · 客户端直连公网 · 18ms",
  },
  {
    id: "window",
    name: "窗口控制",
    icon: AppWindow,
    cmd: 'tauri::window("main").hide_to_dock_background()',
    result: "✓ 主窗口隐藏后台保活 · Dock 点击即刻唤回 · 3ms",
  },
  {
    id: "clipboard",
    name: "剪贴板",
    icon: Clipboard,
    cmd: 'tauri::invoke("ol_copy_image", { sanitized: true })',
    result: "✓ 本机剪贴板安全写入 · 防注入校验通过 · 4ms",
  },
  {
    id: "keychain",
    name: "Keychain",
    icon: KeyRound,
    cmd: 'tauri::invoke("secret_vault_probe", { mode: "0600" })',
    result: "✓ macOS Security Framework 命中 · UI 保持打码态 · 5ms",
  },
];

const snapshots = [
  {
    id: "snap-1",
    title: "重构本地网关上下文预算",
    turns: "42 轮对话",
    time: "昨天 23:14",
    state: "Plan → Edit · 3 路 Subagent 结论已归档",
  },
  {
    id: "snap-2",
    title: "Secret Vault 0600 权限审计",
    turns: "18 轮对话",
    time: "2 天前",
    state: "Ask 模式 · 688 项 cargo test 验收记录已保存",
  },
];

export function Features() {
  const [providerIdx, setProviderIdx] = useState(0);
  const [inspectRelay, setInspectRelay] = useState(false);
  const [contextK, setContextK] = useState(48);
  const [activeToolIdx, setActiveToolIdx] = useState(0);
  const [bottomTab, setBottomTab] = useState<"bridge" | "session">("bridge");
  const [restoredSnap, setRestoredSnap] = useState<string | null>(null);

  const currentProvider = providers[providerIdx];
  const currentTool = localTools[activeToolIdx];
  const isOverGuard = contextK >= 112;
  const effectivePct = Math.min(100, Math.round((contextK / 128) * 100));

  return (
    <section id="features" className="section-space scroll-mt-24 relative overflow-hidden">
      <div className="container-page relative">
        <SectionHeading
          eyebrow="能力实验室"
          title="每一项能力，都可以现场交互体验"
          description="轻触下方液态玻璃模块：测试 0600 密钥隔离、拖动上下文预算滑块触发 413 保护、点击执行本机工具，或一键恢复历史快照。"
        />

        <div className="mt-14 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* BENTO 1: Vault Core (7 cols) with bespoke light-vault-glass artwork */}
          <LiquidGlassCard className="lg:col-span-7" delay={0.04}>
            <div className="grid h-full grid-cols-1 md:grid-cols-[minmax(0,1.18fr)_minmax(0,0.92fr)]">
              <div className="relative z-10 flex flex-col justify-between p-6 sm:p-8">
                <div>
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#14ad8a] to-[#0a7a60] text-white shadow-[0_8px_18px_-6px_rgba(15,150,120,0.45)]">
                      <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-accent">
                      01 · ZERO CUSTODY VAULT
                    </span>
                  </div>
                  <h3 className="mt-5 font-display text-2xl font-extrabold text-[#0c1a16]">
                    密钥锁在本机，模型由你直连
                  </h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-[#4f655f]">
                    填入你自己的云端模型地址与密钥。凭据存入 macOS Keychain 并以原子{" "}
                    <code className="rounded-md bg-[#0f9678]/10 px-1.5 py-0.5 font-mono text-xs font-semibold text-[#065241]">
                      0600
                    </code>{" "}
                    权限落盘，界面永不回显明文。
                  </p>
                </div>

                {/* Interactive Provider & Mask Inspector */}
                <div className="mt-6 space-y-3">
                  <div className="frosted-well inline-flex flex-wrap gap-1 rounded-2xl p-1">
                    {providers.map((p, idx) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setProviderIdx(idx)}
                        className={`relative cursor-pointer rounded-xl px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                          idx === providerIdx
                            ? "text-[#064e3e]"
                            : "text-[#586e67] hover:text-[#0c1a16]"
                        }`}
                      >
                        {idx === providerIdx && (
                          <motion.span
                            layoutId="vault-provider-pill"
                            transition={{ type: "spring", stiffness: 420, damping: 32 }}
                            className="absolute inset-0 z-0 rounded-xl border border-white bg-white shadow-[0_4px_12px_-3px_rgba(10,48,38,0.16)]"
                          />
                        )}
                        <span className="relative z-10">{p.name}</span>
                      </button>
                    ))}
                  </div>

                  <div className="rounded-2xl border border-white/85 bg-white/75 p-4 font-mono text-[11px] shadow-[inset_0_1px_2px_rgba(12,42,34,0.03)]">
                    <div className="flex items-center justify-between gap-2 text-[#546a64]">
                      <span className="truncate font-medium">{currentProvider.endpoint}</span>
                      <span className="shrink-0 rounded-full bg-[#0f9678]/12 px-2 py-0.5 text-[10px] font-semibold text-[#065241]">
                        {currentProvider.proto}
                      </span>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#0c1a16]/[0.07] pt-3">
                      <div className="flex min-w-0 items-center gap-2">
                        <Lock className="h-3.5 w-3.5 shrink-0 text-primary" aria-hidden="true" />
                        <AnimatePresence mode="wait">
                          <motion.span
                            key={inspectRelay ? "relay" : "masked"}
                            initial={{ opacity: 0, y: 4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: -4 }}
                            transition={{ duration: 0.18 }}
                            className="truncate font-semibold text-[#0c1a16]"
                          >
                            {inspectRelay
                              ? "Gateway _probe_key → Keychain 直发 Bearer"
                              : "••••••••••••（已保存 · 0600 隔离）"}
                          </motion.span>
                        </AnimatePresence>
                      </div>
                      <button
                        type="button"
                        onClick={() => setInspectRelay((v) => !v)}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-[#0f9678]/25 bg-white px-2.5 py-1 text-[10px] font-semibold text-accent shadow-xs transition-transform hover:scale-105 active:scale-95"
                      >
                        {inspectRelay ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                        {inspectRelay ? "UI 视图" : "查看鉴权路径"}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Bespoke Daylight Liquid Glass Vault Cube */}
              <div className="relative min-h-[240px] overflow-hidden bg-[#f5f8f7] md:min-h-full">
                <motion.img
                  src="/visuals/light-vault-glass.jpg"
                  alt="OpenLumind 液态玻璃密钥隔离核心"
                  whileHover={{ scale: 1.06, rotate: 1.5 }}
                  transition={{ type: "spring", stiffness: 180, damping: 20 }}
                  className="h-full w-full object-cover object-center"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-r from-white/55 via-transparent to-transparent max-md:bg-gradient-to-b"
                />
                <div className="liquid-pill absolute bottom-4 right-4 rounded-full px-3 py-1 font-mono text-[10px] font-semibold text-[#064e3e]">
                  chmod 0600 · KEYCHAIN
                </div>
              </div>
            </div>
          </LiquidGlassCard>

          {/* BENTO 2: Context Budget Engine (5 cols) */}
          <LiquidGlassCard className="lg:col-span-5" delay={0.1}>
            <div className="flex h-full flex-col justify-between p-6 sm:p-8">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#14ad8a] to-[#0a7a60] text-white shadow-[0_8px_18px_-6px_rgba(15,150,120,0.45)]">
                    <SlidersHorizontal className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#5e746d]">
                    02 · CONTEXT ENGINE
                  </span>
                </div>
                <h3 className="mt-5 font-display text-2xl font-extrabold text-[#0c1a16]">
                  本地网关掌控上下文预算
                </h3>
                <p className="mt-2.5 text-sm leading-relaxed text-[#4f655f]">
                  在请求发出前完成提示词去重、技能按模式过滤与令牌计量，逼近上限时自动触发{" "}
                  <span className="font-mono font-semibold text-accent">413</span> 硬线压缩保护。
                </p>
              </div>

              <div className="mt-6 rounded-2xl border border-white/85 bg-white/70 p-4 shadow-[inset_0_1px_2px_rgba(12,42,34,0.03)]">
                <div className="flex items-center justify-between font-mono text-xs">
                  <span className="text-[#566c65]">拖动模拟上下文负载</span>
                  <span
                    className={
                      isOverGuard
                        ? "font-bold text-amber-600"
                        : "font-bold text-[#065241]"
                    }
                  >
                    {contextK}k / 128k tok
                  </span>
                </div>

                <input
                  type="range"
                  min={12}
                  max={136}
                  value={contextK}
                  onChange={(e) => setContextK(Number(e.target.value))}
                  aria-label="模拟上下文令牌负载"
                  className="mt-3.5 h-2 w-full cursor-pointer appearance-none rounded-full bg-[#0c1a16]/10 accent-[#0f9678]"
                />

                <div className="mt-3.5 flex h-3 w-full overflow-hidden rounded-full bg-[#0c1a16]/[0.07] p-0.5">
                  <div className="h-full rounded-l-full bg-[#085c49]" style={{ width: "12%" }} />
                  <div className="h-full bg-[#13a886]" style={{ width: "16%" }} />
                  <motion.div
                    animate={{
                      width: `${Math.max(6, Math.min(72, effectivePct - 28))}%`,
                    }}
                    transition={{ type: "spring", stiffness: 220, damping: 24 }}
                    className={`h-full rounded-r-full ${
                      isOverGuard ? "bg-amber-500" : "bg-[#4de0a9]"
                    }`}
                  />
                </div>

                <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]">
                  <div className="flex items-center gap-3 text-[#566c65]">
                    <span className="flex items-center gap-1">
                      <i className="h-2 w-2 rounded-full bg-[#085c49]" /> 提示词
                    </span>
                    <span className="flex items-center gap-1">
                      <i className="h-2 w-2 rounded-full bg-[#13a886]" /> 144 工具
                    </span>
                    <span className="flex items-center gap-1">
                      <i
                        className={`h-2 w-2 rounded-full ${
                          isOverGuard ? "bg-amber-500" : "bg-[#4de0a9]"
                        }`}
                      />{" "}
                      历史与知识
                    </span>
                  </div>
                  <motion.span
                    key={isOverGuard ? "over" : "ok"}
                    initial={{ scale: 0.9, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className={`rounded-full px-2.5 py-0.5 font-semibold ${
                      isOverGuard
                        ? "border border-amber-400/50 bg-amber-100 text-amber-800"
                        : "border border-[#0f9678]/25 bg-[#0f9678]/10 text-[#065241]"
                    }`}
                  >
                    {isOverGuard ? "⚡ 413 保护已自动压缩" : "✓ 预算健康"}
                  </motion.span>
                </div>
              </div>
            </div>
          </LiquidGlassCard>

          {/* BENTO 3: 144 Local Tools Matrix (5 cols) */}
          <LiquidGlassCard className="lg:col-span-5" delay={0.14}>
            <div className="flex h-full flex-col justify-between p-6 sm:p-8">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#14ad8a] to-[#0a7a60] text-white shadow-[0_8px_18px_-6px_rgba(15,150,120,0.45)]">
                    <Cpu className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#5e746d]">
                    03 · 144 LOCAL TOOLS
                  </span>
                </div>
                <h3 className="mt-5 font-display text-2xl font-extrabold text-[#0c1a16]">
                  144 项工具在你的 Mac 直接执行
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[#4f655f]">
                  点击任意原生工具类别，实时体验 Tauri 桌面壳毫秒级本机 IPC 响应，代码永不离机。
                </p>
              </div>

              <div className="mt-5 grid grid-cols-3 gap-2">
                {localTools.map((tool, idx) => {
                  const Icon = tool.icon;
                  const active = idx === activeToolIdx;
                  return (
                    <motion.button
                      key={tool.id}
                      type="button"
                      whileHover={{ y: -2 }}
                      whileTap={{ scale: 0.96 }}
                      onClick={() => setActiveToolIdx(idx)}
                      className={`relative flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border px-2 py-3 text-center transition-colors ${
                        active
                          ? "border-primary/40 bg-white text-[#064e3e] shadow-[0_10px_24px_-10px_rgba(15,150,120,0.32)]"
                          : "border-white/70 bg-white/45 text-[#546a64] hover:bg-white/80 hover:text-[#0c1a16]"
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 ${active ? "text-primary" : "text-[#6d847d]"}`}
                        aria-hidden="true"
                      />
                      <span className="text-[11px] font-semibold">{tool.name}</span>
                    </motion.button>
                  );
                })}
              </div>

              <div className="mt-4 overflow-hidden rounded-2xl border border-white/85 bg-white/75 p-3.5 font-mono text-[11px]">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={currentTool.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                  >
                    <p className="truncate text-[#526862]">
                      <span className="font-bold text-primary">$</span> {currentTool.cmd}
                    </p>
                    <p className="mt-1.5 flex items-center gap-1.5 font-semibold text-[#065241]">
                      <Zap className="h-3 w-3 shrink-0 text-primary" aria-hidden="true" />
                      <span className="truncate">{currentTool.result}</span>
                    </p>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </LiquidGlassCard>

          {/* BENTO 4: Browser Bridge & Session Recovery (7 cols) */}
          <LiquidGlassCard className="lg:col-span-7" delay={0.18}>
            <div className="flex h-full flex-col justify-between p-6 sm:p-8">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="max-w-lg">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-gradient-to-br from-[#14ad8a] to-[#0a7a60] text-white shadow-[0_8px_18px_-6px_rgba(15,150,120,0.45)]">
                      {bottomTab === "bridge" ? (
                        <Globe2 className="h-5 w-5" aria-hidden="true" />
                      ) : (
                        <History className="h-5 w-5" aria-hidden="true" />
                      )}
                    </span>
                    <span className="font-mono text-[11px] font-semibold uppercase tracking-[0.18em] text-[#5e746d]">
                      04 · BRIDGE & PERSISTENCE
                    </span>
                  </div>
                  <h3 className="mt-5 font-display text-2xl font-extrabold text-[#0c1a16]">
                    浏览器桥直连公网 · 整轮会话随时恢复
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#4f655f]">
                    普通网页搜索与浏览器交互均由你的 Mac 直接出公网；SQLite 持久化保存整轮上下文与工作区状态，关闭主窗口隐藏后台，重启依然接续。
                  </p>
                </div>

                {/* Sliding Glass Pill Switcher */}
                <div className="frosted-well flex rounded-full p-1">
                  {(
                    [
                      { id: "bridge", label: "浏览器桥" },
                      { id: "session", label: "整轮会话恢复" },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setBottomTab(tab.id)}
                      className={`relative cursor-pointer rounded-full px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                        bottomTab === tab.id
                          ? "text-[#064e3e]"
                          : "text-[#586e67] hover:text-[#0c1a16]"
                      }`}
                    >
                      {bottomTab === tab.id && (
                        <motion.span
                          layoutId="bento-bridge-tab"
                          transition={{ type: "spring", stiffness: 420, damping: 30 }}
                          className="absolute inset-0 z-0 rounded-full border border-white bg-white shadow-[0_4px_12px_-3px_rgba(10,48,38,0.16)]"
                        />
                      )}
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              <AnimatePresence mode="wait">
                {bottomTab === "bridge" ? (
                  <motion.div
                    key="bridge-pane"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.22 }}
                    className="mt-6 grid gap-3 sm:grid-cols-3"
                  >
                    {[
                      {
                        step: "Chrome 扩展",
                        tag: "EXTENSION",
                        desc: "采集页面 DOM、选中文本与活动标签，不上传第三方中转服务器",
                      },
                      {
                        step: "Native Messaging Host",
                        tag: "LOCAL PIPE",
                        desc: "随桌面包自动注册本机通信管道，双向毫秒级同步上下文",
                      },
                      {
                        step: "客户端直接出公网",
                        tag: "DIRECT NET",
                        desc: "联网搜索与文档抓取由客户端自己发起，默认浏览器打开本机链接",
                      },
                    ].map((node, i) => (
                      <div
                        key={node.step}
                        className="rounded-2xl border border-white/85 bg-white/65 p-4 transition-transform duration-200 hover:-translate-y-1"
                      >
                        <div className="flex items-center justify-between font-mono text-[10px]">
                          <span className="font-semibold text-accent">{node.tag}</span>
                          <span className="text-[#7e948d]">0{i + 1}</span>
                        </div>
                        <p className="mt-2.5 text-sm font-bold text-[#0c1a16]">{node.step}</p>
                        <p className="mt-1.5 text-xs leading-relaxed text-[#526862]">
                          {node.desc}
                        </p>
                      </div>
                    ))}
                  </motion.div>
                ) : (
                  <motion.div
                    key="session-pane"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -8 }}
                    transition={{ duration: 0.22 }}
                    className="mt-6 grid gap-3 sm:grid-cols-2"
                  >
                    {snapshots.map((snap) => {
                      const isRestored = restoredSnap === snap.id;
                      return (
                        <div
                          key={snap.id}
                          className={`rounded-2xl border p-4 transition-all ${
                            isRestored
                              ? "border-primary/45 bg-[#eefbf6]"
                              : "border-white/85 bg-white/70"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[10px] text-[#5e746d]">
                              {snap.time} · {snap.turns}
                            </span>
                            {isRestored && (
                              <span className="inline-flex items-center gap-1 font-mono text-[10px] font-semibold text-accent">
                                <CheckCircle2 className="h-3.5 w-3.5" /> 已恢复
                              </span>
                            )}
                          </div>
                          <p className="mt-2 text-sm font-bold text-[#0c1a16]">{snap.title}</p>
                          <p className="mt-1 font-mono text-[11px] text-[#546a64]">{snap.state}</p>
                          <button
                            type="button"
                            onClick={() => setRestoredSnap(snap.id)}
                            className="mt-3 inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-primary/25 bg-white px-3.5 py-1.5 font-mono text-[11px] font-semibold text-accent shadow-xs transition-all hover:bg-[#0f9678] hover:text-white"
                          >
                            <History className="h-3 w-3" />
                            {isRestored ? "工作区与上下文已接续" : "一键恢复快照"}
                          </button>
                        </div>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </LiquidGlassCard>
        </div>
      </div>
    </section>
  );
}
