import { useEffect, useRef, useState } from "react";
import type { LayoutMode } from "./layoutPreference";
import ideDarkShot from "../assets/layout-preview/ide-dark.webp";
import ideLightShot from "../assets/layout-preview/ide-light.webp";
import desktopDarkShot from "../assets/layout-preview/desktop-dark.webp";
import desktopLightShot from "../assets/layout-preview/desktop-light.webp";

export interface LayoutOnboardingDialogProps {
  readonly open: boolean;
  readonly initialMode?: LayoutMode;
  readonly onConfirm: (mode: LayoutMode) => void;
}

const OPTIONS: ReadonlyArray<{
  id: LayoutMode;
  name: string;
  desc: string;
}> = [
  {
    id: "ide",
    name: "编辑器",
    desc: "以代码为中心。文件、编辑器与 AI 助手并排呈现，适合深度编码与逐行审阅。",
  },
  {
    id: "desktop",
    name: "智能体",
    desc: "以任务为中心。对话居中，由 AI 完成工作；文件、终端与预览按需在右侧打开。",
  },
];

/** 原版 layout-picker 真实界面缩略图（静态 WebP，与 main 首启卡片一致）。 */
function LayoutPreview({ mode }: { mode: LayoutMode }) {
  const dark = typeof document !== "undefined" && document.documentElement.dataset.theme !== "light";
  return (
    <div className="ol-lp-shot ol-lp-shot--img" aria-hidden="true">
      <img
        src={mode === "desktop"
          ? (dark ? desktopDarkShot : desktopLightShot)
          : (dark ? ideDarkShot : ideLightShot)}
        alt=""
        draggable={false}
      />
    </div>
  );
}

export function LayoutOnboardingDialog({
  open,
  initialMode = "ide",
  onConfirm,
}: LayoutOnboardingDialogProps) {
  const [selected, setSelected] = useState<LayoutMode>(initialMode);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setSelected(initialMode);
  }, [open, initialMode]);

  useEffect(() => {
    if (!open) return;
    const timer = requestAnimationFrame(() => {
      rootRef.current?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" || event.key === "Enter") {
        if (event.key === "Enter" && (event.target as HTMLElement | null)?.closest('[role="radio"]')) return;
        event.preventDefault();
        event.stopPropagation();
        onConfirm(selected);
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        setSelected(prev => prev === "ide" ? "desktop" : "ide");
      } else if (event.key === "Tab") {
        const items = Array.from(
          rootRef.current?.querySelectorAll<HTMLElement>('[role="radio"], .ol-lp-go') ?? [],
        );
        if (!items.length) return;
        const idx = items.indexOf(document.activeElement as HTMLElement);
        const next = (idx + (event.shiftKey ? -1 : 1) + items.length) % items.length;
        event.preventDefault();
        items[next]?.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(timer);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, selected, onConfirm]);

  if (!open) return null;
  return (
    <div ref={rootRef} className="ol-lp-veil" role="dialog" aria-modal="true" aria-labelledby="ol-lp-title">
      <div className="ol-lp-body">
        <p className="ol-lp-eyebrow">欢迎使用 OpenLumind</p>
        <h1 id="ol-lp-title" className="ol-lp-title">选择界面布局</h1>
        <p className="ol-lp-sub">两种布局的 AI 能力完全一致，之后可随时在「设置 → 外观」中切换。</p>
        <div className="ol-lp-cards" role="radiogroup" aria-label="选择界面布局">
          {OPTIONS.map(opt => {
            const active = selected === opt.id;
            return (
              <div
                key={opt.id}
                role="radio"
                aria-checked={active}
                tabIndex={active ? 0 : -1}
                data-mode={opt.id}
                className="ol-lp-card"
                onClick={() => setSelected(opt.id)}
                onDoubleClick={() => onConfirm(opt.id)}
                onKeyDown={e => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    onConfirm(opt.id);
                  }
                }}
              >
                <LayoutPreview mode={opt.id} />
                <div className="ol-lp-meta">
                  <span className="ol-lp-name">{opt.name}</span>
                  <span className="ol-lp-radio" aria-hidden="true">
                    <svg viewBox="0 0 12 12" fill="none"><path d="M2 6.2 4.8 9 10 3.2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </span>
                </div>
                <p className="ol-lp-desc">{opt.desc}</p>
              </div>
            );
          })}
        </div>
        <button type="button" className="ol-lp-go" onClick={() => onConfirm(selected)}>
          开始使用
        </button>
      </div>
    </div>
  );
}
