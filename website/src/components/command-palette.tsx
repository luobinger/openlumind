import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowUpRight,
  Cpu,
  Download,
  FileText,
  Film,
  KeyRound,
  Layers,
  Play,
  Search,
  Sparkles,
  Terminal,
  Workflow,
  X,
} from "lucide-react";

type CommandAction = {
  id: string;
  group: string;
  title: string;
  subtitle: string;
  shortcut?: string;
  icon: typeof Terminal;
  run: () => void;
};

type CommandPaletteProps = {
  open: boolean;
  onClose: () => void;
  onTriggerIdeMode: (mode: "Ask" | "Plan" | "Edit") => void;
  onTriggerArchScenario: (index: number) => void;
  onTriggerWorkflowRun: () => void;
  onOpenFilm: () => void;
};

export function CommandPalette({
  open,
  onClose,
  onTriggerIdeMode,
  onTriggerArchScenario,
  onTriggerWorkflowRun,
  onOpenFilm,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const scrollTo = (id: string) => {
    const el = document.querySelector(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const actions = useMemo<CommandAction[]>(
    () => [
      {
        id: "play-client-film",
        group: "实时交互演练",
        title: "播放 45 秒 OpenLumind 客户端概念宣传片",
        subtitle: "6 幕 Match-Cut 连续非线性动效 + Web Audio 玻璃音效",
        shortcut: "F",
        icon: Film,
        run: () => {
          onClose();
          onOpenFilm();
        },
      },
      {
        id: "ide-edit",
        group: "实时交互演练",
        title: "在工作台体验 Edit 模式与 Inline Diff",
        subtitle: "跳转到液态玻璃 IDE 并生成可应用的代码补丁",
        shortcut: "E",
        icon: Sparkles,
        run: () => {
          onTriggerIdeMode("Edit");
          scrollTo("#workbench");
          onClose();
        },
      },
      {
        id: "ide-plan",
        group: "实时交互演练",
        title: "在工作台切换至 Plan 任务规划模式",
        subtitle: "查看 OpenLumind 先规划步骤、确认再执行的工作流",
        shortcut: "P",
        icon: Layers,
        run: () => {
          onTriggerIdeMode("Plan");
          scrollTo("#workbench");
          onClose();
        },
      },
      {
        id: "arch-vault",
        group: "实时交互演练",
        title: "运行架构模拟：密钥 0600 与 Keychain 鉴权路径",
        subtitle: "实时观测凭据如何在本机隔离且直连自选模型",
        shortcut: "K",
        icon: KeyRound,
        run: () => {
          onTriggerArchScenario(2);
          scrollTo("#architecture");
          onClose();
        },
      },
      {
        id: "workflow-run",
        group: "实时交互演练",
        title: "启动 3 路并行 Subagent 实景扫描",
        subtitle: "同时运行死代码扫描、冲突审计与未处理边界检查",
        shortcut: "R",
        icon: Play,
        run: () => {
          onTriggerWorkflowRun();
          scrollTo("#workflow");
          onClose();
        },
      },
      {
        id: "nav-features",
        group: "页面导航",
        title: "能力实验室 (Liquid Glass Bento)",
        subtitle: "体验 0600 密钥库、上下文预算滑块与 144 本机工具",
        icon: Cpu,
        run: () => {
          scrollTo("#features");
          onClose();
        },
      },
      {
        id: "nav-arch",
        group: "页面导航",
        title: "双平面运行架构模拟",
        subtitle: "查看 localhost:8787 随包大脑网关数据包流向",
        icon: Terminal,
        run: () => {
          scrollTo("#architecture");
          onClose();
        },
      },
      {
        id: "nav-workflow",
        group: "页面导航",
        title: "并行 Subagent 工作流剧场",
        subtitle: "从理解项目、并行执行到人工确认汇总",
        icon: Workflow,
        run: () => {
          scrollTo("#workflow");
          onClose();
        },
      },
      {
        id: "nav-download",
        group: "开始使用",
        title: "获取 macOS 桌面版 & 构建命令",
        subtitle: "查看 ~/Applications/OpenLumind.app 与打包验证脚本",
        icon: Download,
        run: () => {
          scrollTo("#download");
          onClose();
        },
      },
      {
        id: "copy-path",
        group: "快捷操作",
        title: "复制正式安装路径 ~/Applications/OpenLumind.app",
        subtitle: "复制到剪贴板，macOS Apple Silicon 原生桌面包",
        icon: FileText,
        run: async () => {
          try {
            await navigator.clipboard.writeText("~/Applications/OpenLumind.app");
            setToast("已复制 ~/Applications/OpenLumind.app");
            window.setTimeout(() => {
              setToast(null);
              onClose();
            }, 900);
          } catch {
            onClose();
          }
        },
      },
    ],
    [onClose, onOpenFilm, onTriggerArchScenario, onTriggerIdeMode, onTriggerWorkflowRun]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.subtitle.toLowerCase().includes(q) ||
        a.group.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIndex(0);
      setToast(null);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelectedIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelectedIndex((prev) =>
          filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (event.key === "Enter" && filtered[selectedIndex]) {
        event.preventDefault();
        filtered[selectedIndex].run();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, filtered, selectedIndex, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[100] flex items-start justify-center bg-[#0c1a16]/25 px-4 pt-[12vh] backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-label="OpenLumind 命令面板"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: -14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={{ type: "spring", stiffness: 380, damping: 30 }}
            className="liquid-glass w-full max-w-2xl overflow-hidden rounded-[28px] shadow-[inset_0_1.5px_0_rgba(255,255,255,0.98),0_40px_100px_-24px_rgba(10,40,32,0.28)]"
          >
            <div className="flex items-center gap-3 border-b border-[#0c1a16]/[0.08] bg-white/55 px-5 py-4">
              <Search className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="输入命令、搜索模块，或直接启动交互演示..."
                className="w-full bg-transparent text-sm font-medium text-[#0c1a16] placeholder:text-[#788f88] focus:outline-none"
              />
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-[#0c1a16]/10 bg-white/75 text-[#526862] transition-colors hover:bg-white hover:text-[#0c1a16]"
                aria-label="关闭命令面板"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="code-scroll max-h-[52vh] overflow-y-auto p-2.5">
              {filtered.length === 0 ? (
                <div className="py-10 text-center font-mono text-xs text-[#647b74]">
                  未找到匹配「{query}」的命令
                </div>
              ) : (
                <ul role="listbox" className="space-y-1">
                  {filtered.map((item, idx) => {
                    const Icon = item.icon;
                    const isSelected = idx === selectedIndex;
                    return (
                      <li key={item.id}>
                        <button
                          type="button"
                          onMouseEnter={() => setSelectedIndex(idx)}
                          onClick={item.run}
                          className={`flex w-full cursor-pointer items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left transition-all ${
                            isSelected
                              ? "border border-white bg-white/95 shadow-[0_8px_22px_-10px_rgba(12,50,40,0.18)]"
                              : "border border-transparent hover:bg-white/50"
                          }`}
                        >
                          <span
                            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
                              isSelected
                                ? "bg-gradient-to-br from-[#13ad8a] to-[#0a7f64] text-white shadow-sm"
                                : "bg-[#0f9678]/10 text-primary"
                            }`}
                          >
                            <Icon className="h-4 w-4" aria-hidden="true" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-bold text-[#0c1a16]">
                                {item.title}
                              </span>
                              <span className="hidden rounded-full bg-[#0f9678]/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#065241] sm:inline">
                                {item.group}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs text-[#546a64]">
                              {item.subtitle}
                            </p>
                          </div>
                          {item.shortcut ? (
                            <kbd className="rounded-lg border border-[#0c1a16]/12 bg-white px-2 py-0.5 font-mono text-[11px] font-bold text-accent shadow-2xs">
                              {item.shortcut}
                            </kbd>
                          ) : (
                            <ArrowUpRight className="h-4 w-4 shrink-0 text-[#7d948d]" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#0c1a16]/[0.07] bg-white/55 px-5 py-2.5 font-mono text-[11px] text-[#586e67]">
              {toast ? (
                <span className="font-semibold text-accent">{toast}</span>
              ) : (
                <div className="flex items-center gap-4">
                  <span>↑↓ 选择</span>
                  <span>↵ 执行</span>
                  <span>ESC 关闭</span>
                </div>
              )}
              <div className="flex items-center gap-2 text-[10px] font-semibold text-[#065241]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#10b981]" />
                <span>LOCAL GATEWAY :8787 · 144 TOOLS · 0600 VAULT</span>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
