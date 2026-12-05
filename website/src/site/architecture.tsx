import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  BookOpen,
  Cloud,
  Globe2,
  KeyRound,
  Layers3,
  Lock,
  Monitor,
  Radio,
  Search,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import { SectionHeading } from "./site-header";
import { LiquidGlassCard } from "../components/liquid-glass-card";

const gatewayNodes = [
  {
    id: "prompt",
    title: "提示词装配与去重",
    description: "按 Ask / Plan / Edit / Subagent 模式动态拼装角色与规则，避免跨模式重复注入技能。",
    metric: "89 技能去重",
    icon: Layers3,
  },
  {
    id: "tools",
    title: "144 工具表注入",
    description: "统一向模型暴露经过安全边界校验的本机工具 schema，精准声明文件、终端与桥接能力。",
    metric: "tools: 144",
    icon: Wrench,
  },
  {
    id: "knowledge",
    title: "本地知识与记忆检索",
    description: "直接检索项目内知识库与工作区索引，把最相关的上下文材料送入本轮请求。",
    metric: "零延迟检索",
    icon: BookOpen,
  },
  {
    id: "budget",
    title: "上下文预算与 413 保护",
    description: "实时计量 Responses / Anthropic / Chat 请求体积，触达上限前优雅裁剪防止超载。",
    metric: "413 硬线",
    icon: Search,
  },
  {
    id: "protocol",
    title: "多协议翻译与代发",
    description: "抹平 OpenAI / Anthropic / xAI 等接口差异，回注册表安全提取真 key 直连云端模型。",
    metric: "Multi-API",
    icon: ArrowRight,
  },
];

const scenarios = [
  {
    id: "refactor",
    label: "① 代码重构与落盘",
    short: "桌面壳读取源码 → 本地网关装配上下文 → 自选模型流式返回 → 本机应用补丁",
    boundaryLabel: "代码执行留在 Mac · 推理直连自选模型",
    touchesCloudModel: true,
    touchesDirectWeb: false,
    activeGatewayNode: 1,
    hops: ["Tauri Shell (Mac)", "Local Brain Gateway :8787", "User Model API", "Local Workspace FS"],
    latency: "11ms 本地编排 · 流式直连",
    payload: `{
  "route": "shell -> gateway:8787 -> user_model -> shell.apply_patch",
  "tools_injected": 144,
  "workspace_boundary": "STRICT_LOCAL_MACOS",
  "secret_exposure": "NONE (resolved via local registry)"
}`,
  },
  {
    id: "search",
    label: "② 实时联网搜索文档",
    short: "客户端直接发起公网检索与页面抓取，无需经过任何云端中转或账号体系",
    boundaryLabel: "客户端直接出公网 · 零第三方代理",
    touchesCloudModel: false,
    touchesDirectWeb: true,
    activeGatewayNode: 2,
    hops: ["Tauri Shell (Mac)", "Direct Public Web", "Local Knowledge Cache"],
    latency: "客户端直连公网 · 0 中转",
    payload: `{
  "route": "tauri_client -> public_internet (direct)",
  "proxy_hosted_by_openlumind": false,
  "default_browser_open": true,
  "cached_locally": "SQLite session snapshot"
}`,
  },
  {
    id: "vault",
    label: "③ 密钥 0600 鉴权探测",
    short: "编辑自定义模型后拉取模型列表：UI 只传占位符，网关内部回注册表取真 key 探测",
    boundaryLabel: "Keychain + 0600 隔离 · UI 永不接触明文",
    touchesCloudModel: true,
    touchesDirectWeb: false,
    activeGatewayNode: 4,
    hops: ["UI (••••••••)", "secret_vault.rs (Keychain)", "Gateway _probe_key", "User Endpoint /v1/models"],
    latency: "5ms Keychain 读取 · 0600 校验",
    payload: `{
  "tauri_cmd": "secret_vault_set / _probe_key",
  "ui_display": "••••••••（已保存）",
  "index_permission": "0600 (owner rw only)",
  "target": "user_configured_endpoint_only"
}`,
  },
  {
    id: "bridge",
    label: "④ 浏览器桥联动操作",
    short: "通过本机 Native Messaging 管道连接你的浏览器扩展，直接读取或辅助当前页面",
    boundaryLabel: "纯本机管道通信 · 0 字节经过第三方云",
    touchesCloudModel: false,
    touchesDirectWeb: false,
    activeGatewayNode: 0,
    hops: ["OpenLumind.app", "Native Messaging Host", "Local Browser Extension"],
    latency: "14ms 本机管道 · 100% 本地闭环",
    payload: `{
  "channel": "native_messaging_host (macOS IPC)",
  "cloud_relay": "DISABLED (0 bytes external)",
  "lifecycle": "auto-started & reclaimed with OpenLumind.app"
}`,
  },
];

function KineticFlowConduit({
  active,
  labelTop,
  labelBottom,
}: {
  active: boolean;
  labelTop: string;
  labelBottom: string;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-2 lg:px-1 lg:py-0" aria-hidden="true">
      <span
        className={`font-mono text-[10px] font-semibold tracking-wider transition-colors ${
          active ? "text-accent" : "text-[#8ea39c]"
        }`}
      >
        {labelTop}
      </span>

      <div className="relative my-2 flex items-center justify-center">
        {/* Horizontal SVG Animated Flow (Desktop) */}
        <svg className="hidden h-7 w-16 overflow-visible lg:block" viewBox="0 0 64 28" fill="none">
          <path
            d="M 2 14 L 62 14"
            stroke={active ? "rgba(15,150,120,0.28)" : "rgba(12,26,22,0.12)"}
            strokeWidth="2.5"
            strokeLinecap="round"
          />
          {active && (
            <>
              <motion.circle
                r="4"
                cy="14"
                fill="#10b981"
                initial={{ cx: 4, opacity: 0 }}
                animate={{ cx: [4, 60], opacity: [0, 1, 1, 0] }}
                transition={{ duration: 1.5, repeat: Infinity, ease: "easeInOut" }}
              />
              <motion.circle
                r="3"
                cy="14"
                fill="#52d6f4"
                initial={{ cx: 60, opacity: 0 }}
                animate={{ cx: [60, 4], opacity: [0, 0.9, 0.9, 0] }}
                transition={{ duration: 1.5, delay: 0.75, repeat: Infinity, ease: "easeInOut" }}
              />
            </>
          )}
        </svg>

        {/* Vertical Flow (Mobile) */}
        <div
          className={`relative h-10 w-0.5 overflow-hidden rounded-full lg:hidden ${
            active ? "bg-primary/30" : "bg-[#0c1a16]/10"
          }`}
        >
          {active && (
            <motion.span
              animate={{ y: [-10, 44] }}
              transition={{ duration: 1.3, repeat: Infinity, ease: "linear" }}
              className="absolute inset-x-0 h-3 rounded-full bg-primary"
            />
          )}
        </div>
      </div>

      <span
        className={`font-mono text-[10px] font-medium tracking-wider transition-colors ${
          active ? "text-[#586e67]" : "text-[#9eb1ab]"
        }`}
      >
        {labelBottom}
      </span>
    </div>
  );
}

export function Architecture({
  scenarioIndex,
  onScenarioChange,
}: {
  scenarioIndex: number;
  onScenarioChange: (idx: number) => void;
}) {
  const [selectedGatewayNode, setSelectedGatewayNode] = useState(1);
  const scenario = scenarios[scenarioIndex] ?? scenarios[0];

  const handleSelectScenario = (idx: number) => {
    onScenarioChange(idx);
    setSelectedGatewayNode(scenarios[idx].activeGatewayNode);
  };

  const activeNode = gatewayNodes[selectedGatewayNode] ?? gatewayNodes[0];

  return (
    <section id="architecture" className="section-space scroll-mt-24 relative overflow-hidden">
      <div className="container-page relative">
        <SectionHeading
          eyebrow="双平面运行架构"
          title="控制面在本地，执行面也在本地"
          description="切换不同实时场景，观察数据流如何在你的 Mac 桌面壳、随包本地大脑网关与外部边界间精准分流。"
        />

        {/* Sliding Liquid Glass Scenario Selector */}
        <div className="mt-10 flex justify-center">
          <div className="liquid-pill inline-flex flex-wrap justify-center gap-1 rounded-full p-1.5">
            {scenarios.map((item, idx) => {
              const isSelected = idx === scenarioIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectScenario(idx)}
                  className={`relative cursor-pointer rounded-full px-4 py-2 text-xs font-semibold transition-colors sm:text-sm ${
                    isSelected ? "text-white" : "text-[#4a615a] hover:text-[#0c1a16]"
                  }`}
                >
                  {isSelected && (
                    <motion.span
                      layoutId="arch-scenario-pill"
                      transition={{ type: "spring", stiffness: 380, damping: 30 }}
                      className="absolute inset-0 z-0 rounded-full bg-gradient-to-b from-[#13ad8a] to-[#0a7f64] shadow-[0_8px_20px_-6px_rgba(15,150,120,0.5)]"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3-Zone Interactive Topology */}
        <div className="mt-8 grid items-stretch gap-4 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.2fr)_auto_minmax(0,0.88fr)]">
          {/* ZONE 1: macOS Shell */}
          <LiquidGlassCard tilt={false} delay={0.04}>
            <div className="flex h-full flex-col p-5 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-gradient-to-br from-[#14ad8a] to-[#0a7a60] text-white shadow-sm">
                    <Monitor className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-accent">
                      Execution Plane
                    </p>
                    <h3 className="font-display text-base font-extrabold text-[#0c1a16]">
                      桌面壳 · 你的 Mac
                    </h3>
                  </div>
                </div>
                <span className="rounded-full bg-[#0f9678]/12 px-2.5 py-0.5 font-mono text-[9px] font-bold text-[#065241]">
                  ACTIVE
                </span>
              </div>

              <p className="mt-3 text-xs leading-relaxed text-[#526862]">
                原生 Tauri / Rust 壳负责全部本机工具执行、窗口生命周期与 SQLite 会话持久化。
              </p>

              <div className="mt-4 grid gap-2.5">
                {[
                  { icon: Terminal, title: "工作区文件 & 终端", sub: "本机读写与命令执行", active: scenario.id === "refactor" },
                  { icon: KeyRound, title: "Keychain & 0600 索引", sub: "凭据永不出界、不回显", active: scenario.id === "vault" },
                  { icon: Globe2, title: "浏览器桥 & 直连公网", sub: "Native Host + 客户端出网", active: scenario.id === "bridge" || scenario.id === "search" },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <motion.div
                      key={item.title}
                      animate={{
                        scale: item.active ? 1.02 : 1,
                      }}
                      transition={{ type: "spring", stiffness: 320, damping: 24 }}
                      className={`rounded-2xl border p-3.5 transition-colors ${
                        item.active
                          ? "border-primary/45 bg-white/95 shadow-[0_12px_26px_-12px_rgba(15,150,120,0.28)]"
                          : "border-white/75 bg-white/50"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <Icon
                          className={`h-3.5 w-3.5 ${item.active ? "text-primary" : "text-[#6c827b]"}`}
                          aria-hidden="true"
                        />
                        <span className="text-xs font-bold text-[#0c1a16]">{item.title}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#586e67]">{item.sub}</p>
                    </motion.div>
                  );
                })}
              </div>

              <div className="mt-auto pt-4">
                <div className="frosted-well flex items-center justify-between rounded-xl px-3 py-2 font-mono text-[10px] text-[#526862]">
                  <span>~/Applications/OpenLumind.app</span>
                  <span className="font-bold text-accent">Rust</span>
                </div>
              </div>
            </div>
          </LiquidGlassCard>

          <KineticFlowConduit active={true} labelTop="IPC / HTTP →" labelBottom="← 工具调用" />

          {/* ZONE 2: Local Brain Gateway with bespoke light-gateway-crystal artwork */}
          <LiquidGlassCard tilt={false} delay={0.1}>
            <div className="relative flex h-full flex-col overflow-hidden p-5 sm:p-6">
              {/* Top crystal visual header */}
              <div className="relative -mx-5 -mt-5 mb-4 h-36 overflow-hidden border-b border-white/75 bg-[#f5f8f7] sm:-mx-6 sm:-mt-6">
                <img
                  src="/visuals/light-gateway-crystal.jpg"
                  onError={(e) => {
                    e.currentTarget.style.display = "none";
                  }}
                  alt="随包本地大脑网关光学路由核心"
                  className="h-full w-full object-cover object-center transition-transform duration-700 hover:scale-105"
                />
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-white/90 via-white/15 to-transparent" />
                <div className="absolute inset-x-5 bottom-3 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#14ad8a] to-[#0a7a60] text-white shadow-md">
                      <Layers3 className="h-4 w-4" aria-hidden="true" />
                    </span>
                    <div>
                      <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-accent">
                        Control Plane · :8787
                      </p>
                      <h3 className="font-display text-base font-extrabold text-[#0c1a16]">
                        随包本地大脑网关
                      </h3>
                    </div>
                  </div>
                  <span className="liquid-pill rounded-full px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#064e3e]">
                    LOCALHOST
                  </span>
                </div>
              </div>

              <div className="grid gap-1.5">
                {gatewayNodes.map((node, idx) => {
                  const Icon = node.icon;
                  const isActive = idx === selectedGatewayNode;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      onClick={() => setSelectedGatewayNode(idx)}
                      className={`relative flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-all ${
                        isActive
                          ? "border-primary/40 bg-white/95 text-[#0c1a16] shadow-[0_8px_20px_-10px_rgba(15,150,120,0.28)]"
                          : "border-white/70 bg-white/45 text-[#526862] hover:bg-white/80 hover:text-[#0c1a16]"
                      }`}
                    >
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-primary" : "text-[#789088]"}`}
                        aria-hidden="true"
                      />
                      <span className="flex-1 text-xs font-semibold">{node.title}</span>
                      <span className="rounded-full bg-[#0f9678]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#065241]">
                        {node.metric}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3.5 rounded-2xl border border-white/85 bg-white/75 p-3.5" aria-live="polite">
                <div className="flex items-center gap-2 font-mono text-[10px] font-bold text-accent">
                  <Radio className="h-3 w-3 animate-pulse text-primary" aria-hidden="true" />
                  <span>{activeNode.title}</span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-[#2c423c]">
                  {activeNode.description}
                </p>
              </div>
            </div>
          </LiquidGlassCard>

          <KineticFlowConduit
            active={scenario.touchesCloudModel || scenario.touchesDirectWeb}
            labelTop={
              scenario.touchesCloudModel
                ? "直连自选模型 →"
                : scenario.touchesDirectWeb
                  ? "客户端直连 →"
                  : "0 外部流量"
            }
            labelBottom={
              scenario.touchesCloudModel
                ? "← 流式 Token"
                : scenario.touchesDirectWeb
                  ? "← 网页结果"
                  : "纯本机闭环"
            }
          />

          {/* ZONE 3: External Boundary */}
          <LiquidGlassCard
            tilt={false}
            delay={0.16}
            className={
              scenario.touchesCloudModel || scenario.touchesDirectWeb ? "" : "opacity-80"
            }
          >
            <div className="flex h-full flex-col p-5 sm:p-6">
              <div className="flex items-center gap-2.5">
                <span className="flex h-9 w-9 items-center justify-center rounded-2xl border border-[#0c1a16]/10 bg-white/80 text-[#0c1a16]">
                  <Cloud className="h-4 w-4" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-[#647b74]">
                    External Edge
                  </p>
                  <h3 className="font-display text-base font-extrabold text-[#0c1a16]">
                    按需外部边界
                  </h3>
                </div>
              </div>

              <div className="mt-4 space-y-2.5">
                <div
                  className={`rounded-2xl border p-3.5 transition-all ${
                    scenario.touchesCloudModel
                      ? "border-primary/45 bg-white/95 shadow-[0_10px_24px_-12px_rgba(15,150,120,0.28)]"
                      : "border-white/70 bg-white/45 opacity-70"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#0c1a16]">你的云端模型 API</span>
                    <span className="font-mono text-[9px] font-bold text-accent">
                      {scenario.touchesCloudModel ? "DIRECT" : "IDLE"}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#546a64]">
                    OpenAI / Anthropic / xAI / 自定义地址，由你填入密钥直连。
                  </p>
                </div>

                <div
                  className={`rounded-2xl border p-3.5 transition-all ${
                    scenario.touchesDirectWeb
                      ? "border-primary/45 bg-white/95 shadow-[0_10px_24px_-12px_rgba(15,150,120,0.28)]"
                      : "border-white/70 bg-white/45 opacity-70"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-[#0c1a16]">公网搜索与网页</span>
                    <span className="font-mono text-[9px] font-bold text-accent">
                      {scenario.touchesDirectWeb ? "DIRECT" : "IDLE"}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] leading-relaxed text-[#546a64]">
                    由客户端直接出公网，无 OpenLumind 云端托管服务。
                  </p>
                </div>
              </div>

              <div className="mt-auto pt-4">
                <div className="rounded-2xl border border-[#0f9678]/20 bg-[#eefbf6] p-3.5 text-[11px] leading-relaxed">
                  <span className="flex items-center gap-1.5 font-mono text-[10px] font-bold text-[#065241]">
                    <Lock className="h-3 w-3 text-primary" /> 零账号 · 零云端托管
                  </span>
                  <p className="mt-1 text-[#455c55]">
                    代码仓库与 API 密钥绝不经过 OpenLumind 任何服务器。
                  </p>
                </div>
              </div>
            </div>
          </LiquidGlassCard>
        </div>

        {/* Live Packet & Boundary Inspector */}
        <LiquidGlassCard tilt={false} className="mt-6" delay={0.2}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0c1a16]/[0.07] bg-white/50 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0f9678]/12 px-3 py-1 font-mono text-[10px] font-bold text-[#065241]">
                <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                {scenario.boundaryLabel}
              </span>
              <span className="text-xs font-medium text-[#2d433d]">{scenario.short}</span>
            </div>
            <span className="font-mono text-[11px] font-semibold text-accent">{scenario.latency}</span>
          </div>

          <AnimatePresence mode="wait">
            <motion.div
              key={scenario.id}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.22 }}
              className="grid gap-4 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:items-center"
            >
              <div>
                <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#647b74]">
                  当前数据包链路 (Route Hops)
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {scenario.hops.map((hop, idx) => (
                    <div key={hop} className="flex items-center gap-2">
                      <span className="rounded-xl border border-white/90 bg-white/85 px-3 py-1.5 font-mono text-xs font-semibold text-[#0c1a16] shadow-xs">
                        {hop}
                      </span>
                      {idx < scenario.hops.length - 1 && (
                        <ArrowRight className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                      )}
                    </div>
                  ))}
                </div>
              </div>

              <pre className="code-scroll overflow-x-auto rounded-2xl border border-[#0c1a16]/[0.07] bg-white/80 p-4 font-mono text-[11px] leading-relaxed text-[#065241]">
                <code>{scenario.payload}</code>
              </pre>
            </motion.div>
          </AnimatePresence>
        </LiquidGlassCard>
      </div>
    </section>
  );
}
