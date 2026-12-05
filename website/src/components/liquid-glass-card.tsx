import { useRef, type ReactNode } from "react";
import { motion, useMotionTemplate, useMotionValue, useSpring } from "framer-motion";

type LiquidGlassCardProps = {
  children: ReactNode;
  className?: string;
  tilt?: boolean;
  delay?: number;
};

export function LiquidGlassCard({
  children,
  className = "",
  tilt = true,
  delay = 0,
}: LiquidGlassCardProps) {
  const ref = useRef<HTMLDivElement | null>(null);

  const mouseX = useMotionValue(0.5);
  const mouseY = useMotionValue(0.5);
  const spotX = useMotionValue(50);
  const spotY = useMotionValue(0);

  const rotateX = useSpring(useMotionValue(0), { stiffness: 220, damping: 24 });
  const rotateY = useSpring(useMotionValue(0), { stiffness: 220, damping: 24 });

  const glareBg = useMotionTemplate`radial-gradient(360px circle at ${spotX}% ${spotY}%, rgba(255, 255, 255, 0.72), rgba(126, 245, 174, 0.14) 36%, transparent 70%)`;

  const handleMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width;
    const py = (event.clientY - rect.top) / rect.height;
    mouseX.set(px);
    mouseY.set(py);
    spotX.set(px * 100);
    spotY.set(py * 100);

    if (tilt) {
      rotateX.set((0.5 - py) * 4.5);
      rotateY.set((px - 0.5) * 4.5);
    }
  };

  const handleLeave = () => {
    rotateX.set(0);
    rotateY.set(0);
    spotX.set(50);
    spotY.set(0);
  };

  return (
    <motion.div
      ref={ref}
      initial={{ opacity: 0, y: 24 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: 0.65, delay, ease: [0.16, 1, 0.3, 1] }}
      style={{
        rotateX: tilt ? rotateX : 0,
        rotateY: tilt ? rotateY : 0,
        transformPerspective: 1100,
      }}
      onPointerMove={handleMove}
      onPointerLeave={handleLeave}
      className={`liquid-glass group relative overflow-hidden rounded-[26px] transition-shadow duration-300 hover:shadow-[inset_0_1.5px_0_rgba(255,255,255,0.98),0_28px_64px_-22px_rgba(10,56,44,0.18)] ${className}`}
    >
      {/* Dynamic liquid glass specular glint following pointer */}
      <motion.div
        aria-hidden="true"
        style={{ background: glareBg }}
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
      />
      {/* Prismatic top glass rim highlight */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-8 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-white to-transparent opacity-90"
      />
      <div className="relative h-full">{children}</div>
    </motion.div>
  );
}
