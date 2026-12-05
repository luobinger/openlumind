import { useEffect, useState } from "react";
import { motion, useScroll, useSpring } from "framer-motion";
import { ArrowRight, Command, Film, Menu, X } from "lucide-react";
import { BrandLockup } from "../components/brand-mark";
import { MagneticButton } from "../components/magnetic-button";

const navLinks = [
  { href: "#features", label: "能力实验室" },
  { href: "#architecture", label: "本地架构" },
  { href: "#workflow", label: "并行工作流" },
  { href: "#download", label: "开始使用" },
];

export function SectionHeading({
  eyebrow,
  title,
  description,
  align = "center",
}: {
  eyebrow: string;
  title: string;
  description?: string;
  align?: "center" | "left";
}) {
  const centered = align === "center";
  return (
    <motion.div
      initial={{ opacity: 0, y: 22 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.35 }}
      transition={{ duration: 0.65, ease: [0.16, 1, 0.3, 1] }}
      className={centered ? "mx-auto max-w-2xl text-center" : "max-w-2xl text-left"}
    >
      <div
        className={`liquid-pill inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 ${
          centered ? "justify-center" : ""
        }`}
      >
        <span
          className="h-2 w-2 rounded-full bg-primary shadow-[0_0_8px_rgba(15,150,120,0.55)]"
          aria-hidden="true"
        />
        <span className="type-eyebrow text-accent">{eyebrow}</span>
      </div>
      <h2 className="mt-5 font-display text-3xl font-extrabold tracking-[-0.035em] text-[#0c1a16] sm:text-4xl lg:text-[2.85rem]">
        {title}
      </h2>
      {description && (
        <p className="mt-4 text-base leading-relaxed text-[#4f655f] sm:text-[1.05rem]">
          {description}
        </p>
      )}
    </motion.div>
  );
}

export function SiteHeader({
  onOpenPalette,
  onOpenFilm,
}: {
  onOpenPalette: () => void;
  onOpenFilm: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [activeHash, setActiveHash] = useState("#features");
  const [hoveredHash, setHoveredHash] = useState<string | null>(null);

  const { scrollYProgress } = useScroll();
  const smoothProgress = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 26,
    restDelta: 0.001,
  });

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 20);
      let current = navLinks[0].href;
      for (const link of navLinks) {
        const el = document.querySelector(link.href);
        if (el && el.getBoundingClientRect().top <= 200) {
          current = link.href;
        }
      }
      setActiveHash(current);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  const highlightHash = hoveredHash ?? activeHash;

  return (
    <header className="sticky top-0 z-50 px-3 pt-3 sm:px-6 sm:pt-4">
      <div
        className={`container-page liquid-pill relative rounded-full transition-all duration-300 ${
          scrolled
            ? "max-w-[76rem] shadow-[inset_0_1.5px_0_rgba(255,255,255,0.96),0_18px_45px_-16px_rgba(10,42,34,0.16)]"
            : "max-w-[82rem]"
        }`}
      >
        {/* Scroll progress bar tucked smoothly along bottom edge of capsule */}
        <motion.div
          aria-hidden="true"
          style={{ scaleX: smoothProgress }}
          className="pointer-events-none absolute inset-x-8 bottom-0 h-[2px] origin-left rounded-full bg-gradient-to-r from-[#0f9678] via-[#34d3a4] to-[#68c7f0] opacity-85"
        />

        <div className="flex h-[60px] items-center justify-between gap-3 px-2 sm:px-3">
          <div className="flex items-center gap-2.5 pl-1">
            <BrandLockup />
            <span className="hidden items-center gap-1.5 rounded-full border border-[#0f9678]/20 bg-[#0f9678]/8 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-accent sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-[#10b981]" />
              v1.0.0
            </span>
          </div>

          {/* Sliding Liquid Glass Nav Links */}
          <nav
            className="hidden items-center gap-1 rounded-full bg-[#0c1a16]/[0.035] p-1 md:flex"
            aria-label="主导航"
            onMouseLeave={() => setHoveredHash(null)}
          >
            {navLinks.map((link) => {
              const isHighlighted = highlightHash === link.href;
              return (
                <a
                  key={link.href}
                  href={link.href}
                  onMouseEnter={() => setHoveredHash(link.href)}
                  className={`relative rounded-full px-4 py-1.5 text-sm font-medium transition-colors duration-200 ${
                    isHighlighted ? "text-[#063d31]" : "text-[#4f655f] hover:text-[#0c1a16]"
                  }`}
                >
                  {isHighlighted && (
                    <motion.span
                      layoutId="nav-liquid-pill"
                      transition={{ type: "spring", stiffness: 380, damping: 32 }}
                      className="absolute inset-0 z-0 rounded-full border border-white/95 bg-white/92 shadow-[0_4px_14px_-4px_rgba(10,48,38,0.16),inset_0_1px_0_rgba(255,255,255,1)]"
                    />
                  )}
                  <span className="relative z-10">{link.label}</span>
                </a>
              );
            })}
          </nav>

          <div className="hidden items-center gap-2 md:flex">
            <button
              type="button"
              onClick={onOpenFilm}
              className="frosted-well inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 font-mono text-xs font-semibold text-[#064e3e] transition-all hover:border-primary/35 hover:bg-white/90 hover:text-primary"
              aria-label="播放 45 秒客户端宣传片"
            >
              <Film className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>45s 宣传片</span>
            </button>
            <button
              type="button"
              onClick={onOpenPalette}
              className="frosted-well inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full px-3.5 font-mono text-xs text-[#3f5750] transition-all hover:border-primary/35 hover:bg-white/80 hover:text-primary"
              aria-label="打开命令面板"
            >
              <Command className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
              <span>命令</span>
              <kbd className="rounded-md border border-[#0c1a16]/10 bg-white/85 px-1.5 py-0.5 text-[10px] font-semibold text-[#0c1a16]">
                ⌘K
              </kbd>
            </button>
            <MagneticButton href="#download" className="min-h-9 px-4 py-1.5 text-xs">
              获取桌面版
              <ArrowRight
                className="h-3.5 w-3.5 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </MagneticButton>
          </div>

          <div className="flex items-center gap-2 md:hidden">
            <button
              type="button"
              onClick={onOpenPalette}
              className="frosted-well inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-primary"
              aria-label="打开命令面板"
            >
              <Command className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="frosted-well inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-[#0c1a16]"
              aria-label={open ? "关闭菜单" : "打开菜单"}
              aria-expanded={open}
              aria-controls="mobile-navigation"
              onClick={() => setOpen((value) => !value)}
            >
              {open ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>
      </div>

      {open && (
        <motion.nav
          id="mobile-navigation"
          initial={{ opacity: 0, y: -10, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -10 }}
          aria-label="移动端导航"
          className="liquid-glass container-page mt-2 rounded-3xl p-4 md:hidden"
        >
          <div className="flex flex-col gap-1">
            {navLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="flex min-h-11 items-center rounded-2xl px-4 text-sm font-medium text-[#0c1a16] transition-colors hover:bg-white/70 hover:text-primary"
              >
                {link.label}
              </a>
            ))}
            <a
              href="#download"
              onClick={() => setOpen(false)}
              className="mt-2 inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#13ad8a] to-[#0b8166] px-4 text-sm font-semibold text-white"
            >
              获取 macOS 桌面版 <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </a>
          </div>
        </motion.nav>
      )}
    </header>
  );
}
