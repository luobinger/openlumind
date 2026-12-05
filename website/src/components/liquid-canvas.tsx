import { useEffect, useRef } from "react";

type Orb = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  hue: string;
  phase: number;
};

type Ripple = {
  x: number;
  y: number;
  r: number;
  alpha: number;
};

export function LiquidCanvas({ className = "" }: { className?: string }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let width = 0;
    let height = 0;
    let rafId = 0;
    const mouse = { x: -999, y: -999, lastX: -999, lastY: -999, active: false };
    const ripples: Ripple[] = [];

    const hues = [
      "rgba(77, 224, 169, 0.24)",
      "rgba(126, 214, 245, 0.22)",
      "rgba(20, 163, 130, 0.16)",
      "rgba(182, 245, 220, 0.30)",
      "rgba(196, 232, 255, 0.24)",
    ];

    let orbs: Orb[] = [];

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = parent.clientWidth;
      height = parent.clientHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      orbs = Array.from({ length: 6 }, (_, i) => ({
        x: (width / 6) * i + Math.random() * 140,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.45,
        vy: (Math.random() - 0.5) * 0.35,
        radius: 170 + Math.random() * 170,
        hue: hues[i % hues.length],
        phase: Math.random() * Math.PI * 2,
      }));
    };

    resize();
    window.addEventListener("resize", resize);

    let lastRippleAt = 0;
    const onPointerMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      mouse.active = x >= 0 && x <= rect.width && y >= 0 && y <= rect.height;
      if (mouse.active) {
        const dist = Math.hypot(x - mouse.lastX, y - mouse.lastY);
        const now = performance.now();
        if (dist > 44 && now - lastRippleAt > 120 && !reducedMotion) {
          ripples.push({ x, y, r: 12, alpha: 0.32 });
          if (ripples.length > 8) ripples.shift();
          lastRippleAt = now;
          mouse.lastX = x;
          mouse.lastY = y;
        }
        mouse.x = x;
        mouse.y = y;
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });

    let t = 0;

    const render = () => {
      t += 0.008;
      ctx.clearRect(0, 0, width, height);

      // Soft fluid optical caustics drifting behind frosted glass
      for (const orb of orbs) {
        if (!reducedMotion) {
          orb.x += orb.vx + Math.sin(t + orb.phase) * 0.25;
          orb.y += orb.vy + Math.cos(t * 0.8 + orb.phase) * 0.25;

          if (mouse.active) {
            const dx = mouse.x - orb.x;
            const dy = mouse.y - orb.y;
            const dist = Math.hypot(dx, dy);
            if (dist < 380 && dist > 1) {
              orb.x += (dx / dist) * 0.38;
              orb.y += (dy / dist) * 0.38;
            }
          }

          if (orb.x < -orb.radius) orb.x = width + orb.radius * 0.8;
          if (orb.x > width + orb.radius) orb.x = -orb.radius * 0.8;
          if (orb.y < -orb.radius) orb.y = height + orb.radius * 0.8;
          if (orb.y > height + orb.radius) orb.y = -orb.radius * 0.8;
        }

        const r = orb.radius * (0.94 + 0.08 * Math.sin(t * 1.4 + orb.phase));
        const grad = ctx.createRadialGradient(orb.x, orb.y, 0, orb.x, orb.y, r);
        grad.addColorStop(0, orb.hue);
        grad.addColorStop(0.55, orb.hue.replace(/[\d.]+\)$/, "0.08)"));
        grad.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(orb.x, orb.y, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Mouse refractive glass ripple rings
      for (let i = ripples.length - 1; i >= 0; i -= 1) {
        const rp = ripples[i];
        rp.r += 2.2;
        rp.alpha *= 0.965;
        if (rp.alpha < 0.01) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(15, 150, 120, ${rp.alpha.toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r * 0.88, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(rp.alpha * 1.4).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      if (!reducedMotion) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    render();

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", onPointerMove);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`pointer-events-none fixed inset-0 -z-20 h-full w-full ${className}`}
    />
  );
}
