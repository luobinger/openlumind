import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  FileSearch,
  GitMerge,
  Loader2,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Workflow as WorkflowIcon,
} from "lucide-react";
import { SectionHeading } from "./site-header";
import { LiquidGlassCard } from "../components/liquid-glass-card";

const steps = [
  {
    number: "01",
    title: "理解项目上下文",
    subtitle: "Context Assembly",
    description: "扫描工作区目录、检索本地知识与 144 项工具边界，把模糊需求整理为可执行计划。",
  },
  {
    number: "02",
    title: "多路 Subagent 并行",
    subtitle: "Parallel Fan-Out",
    description: "把独立调研与检查任务拆给多个只读/执行 Subagent 同时推进，互不阻塞主线程。",
  },
  {
    number: "03",
    title: "汇总与人工确认",
    subtitle: "Review & Verify",
    description: "聚合各路发现的文件行号与修改建议，由你逐条核准后再进入本机编辑与测试验收。",
  },
];

const agentLanes = [
  {
    id: "dead-code",
    icon: Search,
    title: "死代码与冗余技能扫描",
    scope: "product/app/src/**",
    logs: [
      "遍历 97 个模块导出符号...",
      "检测跨模式提示词重复注入点...",
      "定位 2 处已退出入口的历史兼容导出",
    ],
    findingFile: "src/legacy/tool-catalog.js:48",
    findingSummary: "发现 2 个无外部引用的历史目录映射，建议移入归档并清理引用。",
    severity: "低风险 · 可清理",
  },
  {
    id: "merge-conflict",
    icon: GitMerge,
    title: "合并冲突与快照一致性审计",
    scope: "product/release/** & git diff",
    logs: [
      "校验工作区冲突标记 <<<<<<< / >>>>>>>...",
      "核对 prepare_dist.sh 固定快照哈希...",
      "检查 0 处残余冲突标记，快照完整对齐",
    ],
    findingFile: "product/scripts/prepare_dist.sh:112",
    findingSummary: "全仓零冲突标记；v1.0.0 固定快照校验和与已安装包基线 100% 一致。",
    severity: "已通过 · 零异常",
  },
  {
    id: "boundary-guard",
    icon: ShieldAlert,
    title: "未处理边界与安全防线检查",
    scope: "src-tauri/ & local_brain_gateway/",
    logs: [
      "扫描 files.rs 悬空软链与根目录黑名单...",
      "校验 enforce_context_budget 413 边界...",
      "验证 secret_vault 0600 原子权限写入",
    ],
    findingFile: "src-tauri/src/files.rs:204",
    findingSummary: "补充 1 处数组切片边界保护，拦截越界路径并返回结构化错误。",
    severity: "建议合入 · 含单测",
  },
];

export function Workflow({ runSignal }: { runSignal: number }) {
  const [activeStep, setActiveStep] = useState(1);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<[number, number, number]>([100, 100, 100]);
  const [approved, setApproved] = useState<Record<string, boolean>>({
    "dead-code": true,
    "merge-conflict": true,
    "boundary-guard": false,
  });

  const startSimulation = () => {
    setActiveStep(1);
    setRunning(true);
    setProgress([0, 0, 0]);
  };

  useEffect(() => {
    if (runSignal > 0) startSimulation();
  }, [runSignal]);

  useEffect(() => {
    if (!running) return;
    const speeds = [9, 13, 7];
    const timer = window.setInterval(() => {
      setProgress((prev) => {
        const next: [number, number, number] = [
          Math.min(100, prev[0] + speeds[0]),
          Math.min(100, prev[1] + speeds[1]),
          Math.min(100, prev[2] + speeds[2]),
        ];
        if (next[0] === 100 && next[1] === 100 && next[2] === 100) {
          window.clearInterval(timer);
          setRunning(false);
        }
        return next;
      });
    }, 105);
    return () => window.clearInterval(timer);
  }, [running]);

  const approvedCount = Object.values(approved).filter(Boolean).length;

  return (
    <section id="workflow" className="section-space scroll-mt-24 relative overflow-hidden">
      <div className="container-page relative">
        <SectionHeading
          eyebrow="并行协作剧场"
          title="从一句话需求，到可验证的工程结果"
          description="切换三个阶段，或点击「启动并行演练」，观察 3 路 Subagent 如何同步完成本机代码审计并汇总待你确认。"
        />

        {/* Interactive 3-Step Liquid Glass Selector */}
        <div className="mt-12 grid gap-4 md:grid-cols-3">
          {steps.map((step, i) => {
            const isActive = i === activeStep;
            return (
              <motion.button
                key={step.number}
                type="button"
                whileHover={{ y: -3 }}
                whileTap={{ scale: 0.985 }}
                onClick={() => setActiveStep(i)}
                aria-pressed={isActive}
                className={`relative cursor-pointer overflow-hidden rounded-[24px] p-5 text-left transition-all duration-200 ${
                  isActive
                    ? "liquid-glass border-primary/40 shadow-[inset_0_1.5px_0_rgba(255,255,255,1),0_20px_48px_-18px_rgba(15,150,120,0.25)]"
                    : "frosted-glass opacity-85 hover:opacity-100"
                }`}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-mono text-xs font-bold tracking-widest ${
                        isActive ? "text-accent" : "text-[#6d847d]"
                      }`}
                    >
                      {step.number}
                    </span>
                    <span className="font-mono text-[10px] text-[#7a9089]">
                      · {step.subtitle}
                    </span>
                  </div>
                  <span
                    className={`flex h-5 w-5 items-center justify-center rounded-full border transition-colors ${
                      isActive
                        ? "border-primary bg-primary/15"
                        : "border-[#0c1a16]/15 bg-white/60"
                    }`}
                    aria-hidden="true"
                  >
                    {isActive && (
                      <motion.span
                        layoutId="workflow-step-dot"
                        className="h-2 w-2 rounded-full bg-primary"
                      />
                    )}
                  </span>
                </div>
                <h3 className="mt-4 font-display text-lg font-extrabold text-[#0c1a16]">
                  {step.title}
                </h3>
                <p className="mt-2 text-xs leading-relaxed text-[#526862] sm:text-sm">
                  {step.description}
                </p>
              </motion.button>
            );
          })}
        </div>

        {/* Dynamic Liquid Glass Theater Stage */}
        <LiquidGlassCard tilt={false} className="mt-7" delay={0.1}>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#0c1a16]/[0.07] bg-white/55 px-5 py-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <WorkflowIcon className="h-4 w-4 text-primary" aria-hidden="true" />
              <span className="text-sm font-bold text-[#0c1a16]">
                {activeStep === 0 && "阶段 01 · 上下文装配与任务拆解"}
                {activeStep === 1 && "阶段 02 · Subagent 3 路并行实时执行"}
                {activeStep === 2 && "阶段 03 · 汇总审查与本机核准"}
              </span>
              <span className="rounded-full bg-[#0f9678]/12 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#065241]">
                {running ? "RUNNING 3 LANES..." : "3 路并发"}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <motion.button
                type="button"
                whileHover={{ scale: 1.03 }}
                whileTap={{ scale: 0.96 }}
                onClick={startSimulation}
                disabled={running}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-gradient-to-b from-[#13ad8a] to-[#0a7f64] px-4 py-1.5 text-xs font-semibold text-white shadow-[0_8px_20px_-6px_rgba(15,150,120,0.5)] transition-all hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {running ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    正在并行扫描...
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    启动并行演练
                  </>
                )}
              </motion.button>
              {activeStep !== 2 && !running && (
                <button
                  type="button"
                  onClick={() => setActiveStep(2)}
                  className="liquid-pill inline-flex cursor-pointer items-center gap-1 rounded-full px-3.5 py-1.5 font-mono text-[11px] font-semibold text-[#064e3e] transition-colors hover:border-primary/35"
                >
                  查看汇总审查 →
                </button>
              )}
            </div>
          </div>

          <AnimatePresence mode="wait">
            {activeStep === 0 && (
              <motion.div
                key="stage-0"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.25 }}
                className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]"
              >
                <div className="rounded-2xl border border-white/85 bg-white/75 p-5">
                  <p className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-accent">
                    USER PROMPT
                  </p>
                  <p className="mt-3 text-base font-semibold leading-relaxed text-[#0c1a16]">
                    “帮我全面体检当前 OpenLumind 仓库：查出无用历史导出、确认没有残留合并冲突，再检查 Rust 文件接口有没有未处理边界。”
                  </p>
                  <div className="mt-5 flex flex-wrap gap-2 font-mono text-[11px]">
                    <span className="rounded-full bg-[#0f9678]/12 px-3 py-1 font-semibold text-[#065241]">
                      模式：Plan → Parallel Subagent
                    </span>
                    <span className="rounded-full border border-[#0c1a16]/10 bg-white px-3 py-1 text-[#526862]">
                      上下文预算：5,180 / 128,000
                    </span>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {[
                    { icon: FileSearch, title: "工作区索引扫描", desc: "自动识别 Tauri Rust 壳、本地大脑网关与前端快照目录结构" },
                    { icon: Sparkles, title: "技能与规则去重", desc: "按任务类型精准挂载只读审计技能，屏蔽冗余工具定义" },
                    { icon: WorkflowIcon, title: "生成 3 路并行子任务", desc: "自动拆分互不冲突的独立扫描范围，准备并发下发" },
                    { icon: CheckCircle2, title: "零写入前置保障", desc: "调研阶段严格只读，任何代码改动必须经由阶段 03 人工核准" },
                  ].map((card) => {
                    const Icon = card.icon;
                    return (
                      <div key={card.title} className="rounded-2xl border border-white/85 bg-white/65 p-4">
                        <Icon className="h-4 w-4 text-primary" aria-hidden="true" />
                        <p className="mt-2.5 text-sm font-bold text-[#0c1a16]">{card.title}</p>
                        <p className="mt-1 text-xs leading-relaxed text-[#526862]">{card.desc}</p>
                      </div>
                    );
                  })}
                </div>
              </motion.div>
            )}

            {activeStep === 1 && (
              <motion.div
                key="stage-1"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.25 }}
                className="p-5 sm:p-6"
              >
                <div className="grid gap-4 md:grid-cols-3">
                  {agentLanes.map((lane, i) => {
                    const Icon = lane.icon;
                    const pct = progress[i];
                    const done = pct >= 100;
                    const logIdx = pct < 35 ? 0 : pct < 80 ? 1 : 2;
                    return (
                      <div
                        key={lane.id}
                        className={`flex flex-col rounded-2xl border p-4 transition-all ${
                          done
                            ? "border-white/90 bg-white/80 shadow-[0_12px_28px_-16px_rgba(10,50,40,0.16)]"
                            : "border-primary/40 bg-[#eefbf6]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#0f9678]/12 text-primary">
                              <Icon className="h-4 w-4" aria-hidden="true" />
                            </span>
                            <div>
                              <p className="text-sm font-bold text-[#0c1a16]">{lane.title}</p>
                              <p className="font-mono text-[10px] text-[#647b74]">{lane.scope}</p>
                            </div>
                          </div>
                          {done ? (
                            <motion.span
                              initial={{ scale: 0.5 }}
                              animate={{ scale: 1 }}
                              transition={{ type: "spring", stiffness: 450, damping: 18 }}
                            >
                              <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                            </motion.span>
                          ) : (
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden="true" />
                          )}
                        </div>

                        <div className="mt-4">
                          <div className="flex items-center justify-between font-mono text-[10px]">
                            <span className="text-[#5a7069]">
                              {done ? "扫描完成" : "并行执行中"}
                            </span>
                            <span className="font-bold text-accent">{pct}%</span>
                          </div>
                          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-[#0c1a16]/[0.08]">
                            <motion.div
                              animate={{ width: `${pct}%` }}
                              transition={{ duration: 0.12 }}
                              className="h-full rounded-full bg-gradient-to-r from-[#0f9678] via-[#1bc49c] to-[#4de0a9]"
                            />
                          </div>
                        </div>

                        <div className="frosted-well mt-3.5 flex-1 rounded-xl p-3 font-mono text-[11px] leading-relaxed">
                          {lane.logs.slice(0, logIdx + 1).map((line, lIdx) => (
                            <p
                              key={line}
                              className={
                                lIdx === logIdx
                                  ? "font-semibold text-[#065241]"
                                  : "text-[#637972]"
                              }
                            >
                              › {line}
                            </p>
                          ))}
                        </div>

                        <div className="mt-3 flex items-center justify-between border-t border-[#0c1a16]/[0.06] pt-2.5 font-mono text-[10px]">
                          <span className="truncate text-[#5c726b]">{lane.findingFile}</span>
                          <span className="shrink-0 font-semibold text-accent">{lane.severity}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </motion.div>
            )}

            {activeStep === 2 && (
              <motion.div
                key="stage-2"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.25 }}
                className="p-5 sm:p-6"
              >
                <div className="space-y-3">
                  {agentLanes.map((lane) => {
                    const isApproved = Boolean(approved[lane.id]);
                    return (
                      <div
                        key={lane.id}
                        className={`flex flex-col justify-between gap-4 rounded-2xl border p-4 transition-all sm:flex-row sm:items-center ${
                          isApproved
                            ? "border-primary/40 bg-[#eefbf6]"
                            : "border-white/85 bg-white/70"
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-[#0c1a16]">{lane.title}</span>
                            <code className="rounded-md bg-white px-2 py-0.5 font-mono text-[11px] font-semibold text-[#065241] shadow-2xs">
                              {lane.findingFile}
                            </code>
                            <span className="font-mono text-[10px] text-[#5e746d]">
                              {lane.severity}
                            </span>
                          </div>
                          <p className="mt-1.5 text-xs leading-relaxed text-[#4f655f]">
                            {lane.findingSummary}
                          </p>
                        </div>

                        <motion.button
                          type="button"
                          whileTap={{ scale: 0.95 }}
                          onClick={() =>
                            setApproved((prev) => ({ ...prev, [lane.id]: !prev[lane.id] }))
                          }
                          className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full border px-4 py-2 font-mono text-xs font-semibold transition-all ${
                            isApproved
                              ? "border-primary bg-gradient-to-b from-[#13ad8a] to-[#0a7f64] text-white shadow-sm"
                              : "border-[#0c1a16]/12 bg-white text-[#2f453f] hover:border-primary/40 hover:text-primary"
                          }`}
                        >
                          {isApproved ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              已核准进入 Edit
                            </>
                          ) : (
                            "点击核准此项"
                          )}
                        </motion.button>
                      </div>
                    );
                  })}
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#0f9678]/20 bg-white/80 px-4 py-3.5">
                  <div className="text-xs text-[#2d433d]">
                    已核准 <span className="font-mono font-bold text-accent">{approvedCount} / 3</span>{" "}
                    条子代理建议 · 全部改动仅写入你的本地 Mac 工作区，并自动触发回归验收。
                  </div>
                  <button
                    type="button"
                    onClick={startSimulation}
                    className="inline-flex cursor-pointer items-center gap-1.5 font-mono text-[11px] font-semibold text-accent hover:underline"
                  >
                    <RotateCcw className="h-3 w-3" />
                    重新演练 3 路并行
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </LiquidGlassCard>
      </div>
    </section>
  );
}
