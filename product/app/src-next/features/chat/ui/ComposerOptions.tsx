import { useEffect, useRef, useState, type ReactNode } from "react";
import { SolarIcon } from "../../../shared/icons/solarIcons";

// 语气与压缩仍可独立访问，不混入执行方式的选项或焦点序列。
export function ComposerOptions({ children }: { children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);

  return (
    <div ref={container} className="relative"
      onBlur={event => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
      onKeyDown={event => {
        if (open && event.key === "Escape") {
          setOpen(false);
          trigger.current?.focus();
        }
      }}>
      <button ref={trigger} type="button" title="语气与压缩" aria-label="语气与压缩"
        aria-expanded={open} onClick={() => setOpen(!open)}>
        <SolarIcon name="list-filter" size={16} />
      </button>
      {open && <div className="wb-popup wb-composer-options">{children(() => setOpen(false))}</div>}
    </div>
  );
}
