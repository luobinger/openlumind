import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderOpen,
  KeyRound,
  MessagesSquare,
  Terminal,
} from "lucide-react";
import { SectionHeading } from "./site-header";
import { LiquidGlassCard } from "../components/liquid-glass-card";

const commands = [
  {
    id: "path",
    label: "正式应用路径",
    cmd: "open ~/Applications/OpenLumind.app",
    hint: "桌面版自带随包本地大脑网关，无需 Docker 或另起后台服务。",
  },
  {
    id: "build",
    label: "源码打包构建",
    cmd: "bash product/scripts/install_app.sh build",
    hint: "仅生成正式包产物，不覆盖正在运行或已安装的 OpenLumind.app。",
  },
  {
    id: "verify",
    label: "装包基线验证",
    cmd: "bash product/scripts/install_app.sh verify",
    hint: "核对正式包目录、网关健康检查与 v1.0.0 完整前端基线状态。",
  },
  {
    id: "recon",
    label: "全量离线自检",
    cmd: "bash product/recon/run_offline.sh",
    hint: "执行全量离线交付自检（run_offline.sh），确认交付契约与回归守卫全部通过。",
  },
];

const onboardingSteps = [
  {
    id: "step-1",
    icon: FolderOpen,
    number: "01",
    title: "安装到 ~/Applications",
    description: "获取 macOS Apple Silicon 桌面版，直接放入应用程序目录启动，自动拉起随包网关。",
  },
  {
    id: "step-2",
    icon: KeyRound,
    number: "02",
    title: "接入你自己的模型",
    description: "在应用设置里填入云端模型地址、API Key 与模型名，凭据以 Keychain + 0600 存本机。",
  },
  {
    id: "step-3",
    icon: MessagesSquare,
    number: "03",
    title: "打开工作区开始协作",
    description: "选择任意本地代码仓库，在 Ask / Plan / Edit 与并行 Subagent 间无缝切换。",
  },
];

const docs = [
  { href: "PRODUCT.md", label: "产品说明", desc: "v1.0.0 范围与本地执行口径" },
  { href: "INDEX.md", label: "开发索引", desc: "桌面壳、网关与测试验收入口" },
  { href: "design/README.md", label: "设计与交付文档", desc: "架构模块、浏览器桥与发布回滚" },
];

export function Download() {
  const [activeCmdIdx, setActiveCmdIdx] = useState(0);
  const [copied, setCopied] = useState(false);
  const [checkedSteps, setCheckedSteps] = useState<Record<string, boolean>>({
    "step-1": true,
  });

  const currentCmd = commands[activeCmdIdx];

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(currentCmd.cmd);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section id="download" className="section-space scroll-mt-24 relative overflow-hidden">
      <div className="container-page relative">
        <SectionHeading
          eyebrow="开始使用"
          title="一台 Mac，三步进入本地 Agent 工作台"
          description="零账号注册，零云端托管，零 Docker 依赖。把你的模型直接接入你的本地工作区。"
        />

        {/* Interactive 3-Step Glass Checklist */}
        <ol className="mt-12 grid gap-4 md:grid-cols-3">
          {onboardingSteps.map((step, idx) => {
            const Icon = step.icon;
            const done = Boolean(checkedSteps[step.id]);
            return (
              <li key={step.id}>
                <LiquidGlassCard delay={idx * 0.06} className="h-full">
                  <button
                    type="button"
                    onClick={() =>
                      setCheckedSteps((prev) => ({ ...prev, [step.id]: !prev[step.id] }))
                    }
                    className="flex h-full w-full cursor-pointer flex-col p-6 text-left"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold tracking-widest text-accent">
                        {step.number}
                      </span>
                      <span
                        className={`flex h-9 w-9 items-center justify-center rounded-2xl transition-all ${
                          done
                            ? "bg-gradient-to-br from-[#13ad8a] to-[#0a7f64] text-white shadow-sm"
                            : "bg-[#0f9678]/10 text-primary"
                        }`}
                      >
                        {done ? <CheckCircle2 className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                      </span>
                    </div>
                    <h3 className="mt-5 font-display text-lg font-extrabold text-[#0c1a16]">
                      {step.title}
                    </h3>
                    <p className="mt-2 text-sm leading-relaxed text-[#506660]">
                      {step.description}
                    </p>
                    <span className="mt-auto pt-4 font-mono text-[10px] font-semibold text-accent">
                      {done ? "✓ 已就绪（点击切换）" : "○ 点击标记完成"}
                    </span>
                  </button>
                </LiquidGlassCard>
              </li>
            );
          })}
        </ol>

        {/* Frosted Liquid Glass macOS Terminal Card */}
        <LiquidGlassCard tilt={false} className="mt-8" delay={0.14}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0c1a16]/[0.07] bg-white/55 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded-full bg-[#ff5f57]" aria-hidden="true" />
              <span className="h-3 w-3 rounded-full bg-[#febc2e]" aria-hidden="true" />
              <span className="h-3 w-3 rounded-full bg-[#28c840]" aria-hidden="true" />
              <span className="ml-2 font-mono text-[11px] font-semibold text-[#546a64]">
                zsh — openlumind-cli
              </span>
            </div>

            <div className="frosted-well flex flex-wrap items-center gap-0.5 rounded-full p-1">
              {commands.map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveCmdIdx(idx);
                    setCopied(false);
                  }}
                  className={`relative cursor-pointer rounded-full px-3 py-1 font-mono text-[11px] font-semibold transition-colors ${
                    idx === activeCmdIdx
                      ? "text-[#064e3e]"
                      : "text-[#586e67] hover:text-[#0c1a16]"
                  }`}
                >
                  {idx === activeCmdIdx && (
                    <motion.span
                      layoutId="download-cmd-pill"
                      transition={{ type: "spring", stiffness: 420, damping: 32 }}
                      className="absolute inset-0 z-0 rounded-full border border-white bg-white shadow-xs"
                    />
                  )}
                  <span className="relative z-10">{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="p-5 sm:p-7">
            <div className="flex flex-col gap-4 rounded-2xl border border-white/90 bg-white/80 p-4 shadow-[inset_0_1px_2px_rgba(12,42,34,0.03)] sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3 font-mono text-sm">
                <Terminal className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                <AnimatePresence mode="wait">
                  <motion.code
                    key={currentCmd.id}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                    className="truncate font-semibold text-[#0c1a16]"
                  >
                    <span className="mr-2 text-primary">$</span>
                    {currentCmd.cmd}
                    <span
                      className="ml-1 inline-block h-4 w-1.5 animate-pulse rounded-xs bg-primary align-middle"
                      aria-hidden="true"
                    />
                  </motion.code>
                </AnimatePresence>
              </div>

              <motion.button
                type="button"
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                onClick={copyCommand}
                className="inline-flex min-h-10 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full bg-gradient-to-b from-[#13ad8a] to-[#0a7f64] px-5 py-2 text-xs font-semibold text-white shadow-[0_8px_20px_-6px_rgba(15,150,120,0.5)] transition-all hover:brightness-105"
              >
                {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? "已复制到剪贴板" : "复制命令"}
              </motion.button>
            </div>

            <p className="mt-3 font-mono text-xs text-[#546a64]">{currentCmd.hint}</p>

            {/* Documentation Cards */}
            <div className="mt-7 grid gap-3 border-t border-[#0c1a16]/[0.07] pt-6 sm:grid-cols-3">
              {docs.map((doc) => (
                <a
                  key={doc.href}
                  href={doc.href}
                  className="group flex items-start justify-between gap-3 rounded-2xl border border-white/85 bg-white/65 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-primary/35 hover:bg-white/95 hover:shadow-[0_12px_28px_-14px_rgba(15,150,120,0.25)]"
                >
                  <div>
                    <p className="text-sm font-bold text-[#0c1a16] transition-colors group-hover:text-accent">
                      {doc.label}
                    </p>
                    <p className="mt-1 text-xs text-[#566c65]">{doc.desc}</p>
                  </div>
                  <ExternalLink
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#728881] transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-primary"
                    aria-hidden="true"
                  />
                </a>
              ))}
            </div>

            <p className="mt-5 font-mono text-[11px] text-[#647b74]">
              平台支持：macOS 桌面版（Apple Silicon 优先）· 当前 1.0 范围不含移动端、付费与托管账号体系。
            </p>
          </div>
        </LiquidGlassCard>
      </div>
    </section>
  );
}
