import { useRef, type ReactNode } from "react";
import { motion, useSpring } from "framer-motion";

type MagneticButtonProps = {
  children: ReactNode;
  href?: string;
  onClick?: () => void;
  variant?: "primary" | "glass";
  className?: string;
};

export function MagneticButton({
  children,
  href,
  onClick,
  variant = "primary",
  className = "",
}: MagneticButtonProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const x = useSpring(0, { stiffness: 260, damping: 18 });
  const y = useSpring(0, { stiffness: 260, damping: 18 });

  const handleMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dx = event.clientX - (rect.left + rect.width / 2);
    const dy = event.clientY - (rect.top + rect.height / 2);
    x.set(dx * 0.18);
    y.set(dy * 0.18);
  };

  const handleLeave = () => {
    x.set(0);
    y.set(0);
  };

  const base =
    "group relative inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 overflow-hidden rounded-full px-6 py-2.5 text-sm font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 active:scale-[0.98]";
  const styles =
    variant === "primary"
      ? "bg-gradient-to-b from-[#13ad8a] via-[#0f9678] to-[#0a7a60] text-white shadow-[inset_0_1.5px_0_rgba(255,255,255,0.45),0_14px_32px_-10px_rgba(15,150,120,0.52),0_2px_6px_rgba(10,48,38,0.14)] hover:brightness-105"
      : "liquid-pill text-[#0c1a16] hover:border-primary/35 hover:text-primary";

  const inner = (
    <>
      {/* Liquid glass sweep sheen on hover */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-1/3 -translate-x-[160%] skew-x-[-22deg] bg-gradient-to-r from-transparent via-white/45 to-transparent transition-transform duration-700 ease-out group-hover:translate-x-[420%]"
      />
      <span className="relative z-10 inline-flex items-center gap-2">{children}</span>
    </>
  );

  return (
    <motion.div
      ref={ref}
      style={{ x, y }}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className="inline-block"
    >
      {href ? (
        <a href={href} onClick={onClick} className={`${base} ${styles} ${className}`}>
          {inner}
        </a>
      ) : (
        <button type="button" onClick={onClick} className={`${base} ${styles} ${className}`}>
          {inner}
        </button>
      )}
    </motion.div>
  );
}
