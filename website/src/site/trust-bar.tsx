import { useEffect, useRef, useState } from "react";
import { motion, useInView } from "framer-motion";

function AnimatedNumber({ target, suffix = "" }: { target: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  const inView = useInView(ref, { once: true, amount: 0.4 });
  const [val, setVal] = useState(0);

  useEffect(() => {
    if (!inView) return;
    const duration = 950;
    const start = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setVal(Math.round(target * eased));
      if (progress < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [inView, target]);

  return (
    <span ref={ref}>
      {val.toLocaleString()}
      {suffix}
    </span>
  );
}

const specs = [
  { numeric: 3974, suffix: "", unit: "NODE TEST", label: "npm test 全量验收通过" },
  { numeric: 688, suffix: "", unit: "RUST TEST", label: "Tauri 桌面壳 cargo test 全绿" },
  { numeric: 144, suffix: "", unit: "LOCAL TOOLS", label: "本机工具目录直连桌面执行面" },
  { text: "0600", unit: "KEYCHAIN", label: "原子权限本机凭据库，绝不回显" },
  { text: "0 Docker", unit: "NATIVE APP", label: "随包本地大脑网关自动启停回收" },
];

const marqueeTags = [
  "macOS Apple Silicon 原生桌面壳",
  "随包本地大脑网关 :8787",
  "Keychain + 0600 双重凭据隔离",
  "144 项本机工具零云端沙盒",
  "89+ 技能跨模式自动去重",
  "413 上下文预算硬线守卫",
  "OpenAI / Anthropic / xAI / 自定义端点",
  "Browser Bridge Native Host",
  "SQLite 整轮会话持久化恢复",
  "离线全量交付契约守卫验证",
];

export function TrustBar() {
  return (
    <section aria-label="工程验证与系统规格" className="relative overflow-hidden py-8">
      <div className="container-page">
        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 lg:grid-cols-5">
          {specs.map((item, idx) => (
            <motion.div
              key={item.unit}
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={{ duration: 0.55, delay: idx * 0.06, ease: [0.16, 1, 0.3, 1] }}
              whileHover={{ y: -4, transition: { type: "spring", stiffness: 360, damping: 20 } }}
              className="frosted-glass group rounded-[22px] p-4 sm:p-5"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] font-semibold tracking-[0.18em] text-accent">
                  {item.unit}
                </span>
                <span
                  className="h-2 w-2 rounded-full bg-primary/40 transition-all duration-300 group-hover:scale-125 group-hover:bg-primary"
                  aria-hidden="true"
                />
              </div>
              <p className="mt-3 font-display text-2xl font-extrabold tracking-tight text-[#0c1a16] sm:text-[1.75rem]">
                {item.numeric !== undefined ? (
                  <AnimatedNumber target={item.numeric} suffix={item.suffix} />
                ) : (
                  item.text
                )}
              </p>
              <p className="mt-1.5 text-xs leading-snug text-[#536963]">{item.label}</p>
            </motion.div>
          ))}
        </div>
      </div>

      {/* Kinetic Frosted Glass Engineering Marquee */}
      <div className="relative mt-7 overflow-hidden py-2">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-24 bg-gradient-to-r from-[#f4f7f6] to-transparent"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 z-10 w-24 bg-gradient-to-l from-[#f4f7f6] to-transparent"
        />
        <div className="animate-marquee flex w-max gap-3">
          {[...marqueeTags, ...marqueeTags].map((tag, i) => (
            <span
              key={`${tag}-${i}`}
              className="liquid-pill inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-mono text-[11px] font-medium text-[#3b524b]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-primary" aria-hidden="true" />
              {tag}
            </span>
          ))}
        </div>
      </div>
    </section>
  );
}
