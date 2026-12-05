import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Check,
  CheckCircle2,
  Cpu,
  FileCode2,
  FolderOpen,
  GitMerge,
  Globe2,
  KeyRound,
  Layers3,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { BrandGlyph } from "../components/brand-mark";

const TOTAL_DURATION = 45.0;

type ActMeta = {
  id: number;
  start: number;
  end: number;
  name: string;
  subtitle: string;
};

const ACTS: ActMeta[] = [
  { id: 1, start: 0.0, end: 6.5, name: "Act 1 · 晶眸觉醒", subtitle: "原生桌面壳开启" },
  { id: 2, start: 6.5, end: 15.0, name: "Act 2 · 0600 密钥库", subtitle: "Keychain 永不回显" },
  { id: 3, start: 15.0, end: 24.0, name: "Act 3 · 本地网关 :8787", subtitle: "零 Docker 上下文控制" },
  { id: 4, start: 24.0, end: 33.0, name: "Act 4 · 真机与公网", subtitle: "144 工具 + 客户端直连" },
  { id: 5, start: 33.0, end: 39.5, name: "Act 5 · 并行 & 保活", subtitle: "3 路 Subagent + Dock" },
  { id: 6, start: 39.5, end: 45.0, name: "Act 6 · 终极定格", subtitle: "~/Applications/OpenLumind.app" },
];

/* Nonlinear Easing Toolkit */
function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}

function progressIn(t: number, start: number, end: number) {
  if (end <= start) return t >= end ? 1 : 0;
  return clamp01((t - start) / (end - start));
}

function easeOutExpo(x: number) {
  const t = clamp01(x);
  return t === 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

function easeInOutQuart(x: number) {
  const t = clamp01(x);
  return t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2;
}

function springOvershoot(x: number) {
  const t = clamp01(x);
  if (t === 0 || t === 1) return t;
  const c4 = (2 * Math.PI) / 3.1;
  return Math.pow(2, -9 * t) * Math.sin((t * 10 - 0.75) * c4) + 1;
}

function easeInOutCubic(x: number) {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/* Generative Web Audio Glass Sound Engine */
class GlassSoundEngine {
  private ctx: AudioContext | null = null;

  private ensureCtx() {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playTone(freq: number, duration = 0.45, gainPeak = 0.055, type: OscillatorType = "sine") {
    const ctx = this.ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playActCue(actId: number) {
    if (actId === 1) {
      this.playTone(523.25, 0.9, 0.05, "sine");
      window.setTimeout(() => this.playTone(783.99, 1.0, 0.04, "triangle"), 140);
    } else if (actId === 2) {
      this.playTone(329.63, 0.35, 0.05, "triangle");
      window.setTimeout(() => this.playTone(659.25, 0.55, 0.045, "sine"), 120);
    } else if (actId === 3) {
      this.playTone(440, 0.5, 0.045, "sine");
      window.setTimeout(() => this.playTone(587.33, 0.55, 0.045, "sine"), 90);
      window.setTimeout(() => this.playTone(880, 0.7, 0.035, "triangle"), 180);
    } else if (actId === 4) {
      this.playTone(587.33, 0.35, 0.05, "sine");
      window.setTimeout(() => this.playTone(783.99, 0.5, 0.045, "sine"), 100);
    } else if (actId === 5) {
      [523.25, 659.25, 783.99].forEach((f, idx) => {
        window.setTimeout(() => this.playTone(f, 0.32, 0.04, "sine"), idx * 95);
      });
    } else if (actId === 6) {
      [261.63, 392.0, 493.88, 659.25].forEach((f, idx) => {
        window.setTimeout(() => this.playTone(f, 1.8, 0.035, "sine"), idx * 70);
      });
    }
  }
}

export function ClientPromoFilm({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState<0.75 | 1 | 1.5>(1);
  const [muted, setMuted] = useState(false);

  const lastTickRef = useRef<number | null>(null);
  const lastActRef = useRef<number>(0);
  const soundRef = useRef<GlassSoundEngine | null>(null);

  if (!soundRef.current) {
    soundRef.current = new GlassSoundEngine();
  }

  useEffect(() => {
    if (!open) {
      setPlaying(false);
      lastTickRef.current = null;
      return;
    }
    setTime(0);
    setPlaying(true);
    lastActRef.current = 0;
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === " ") {
        e.preventDefault();
        setPlaying((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !playing) {
      lastTickRef.current = null;
      return;
    }
    let raf = 0;
    const step = (now: number) => {
      if (lastTickRef.current !== null) {
        const dt = ((now - lastTickRef.current) / 1000) * speed;
        setTime((prev) => {
          const next = prev + dt;
          if (next >= TOTAL_DURATION) {
            setPlaying(false);
            return TOTAL_DURATION;
          }
          return next;
        });
      }
      lastTickRef.current = now;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [open, playing, speed]);

  const currentAct = useMemo(
    () => ACTS.find((a) => time >= a.start && time < a.end) ?? ACTS[ACTS.length - 1],
    [time]
  );

  useEffect(() => {
    if (!open || !playing || muted) return;
    if (currentAct.id !== lastActRef.current) {
      lastActRef.current = currentAct.id;
      soundRef.current?.playActCue(currentAct.id);
    }
  }, [currentAct.id, muted, open, playing]);

  const jumpTo = (t: number) => {
    lastActRef.current = -1;
    setTime(t);
  };

  if (!open) return null;

  /* Continuous Nonlinear Motion Calculations across 0.0 -> 45.0s */
  // Act 1 (0 - 6.5s)
  const a1RingIn = springOvershoot(progressIn(time, 0.3, 2.3));
  const a1BarIn = springOvershoot(progressIn(time, 0.9, 2.8));
  const a1TitleIn = easeOutExpo(progressIn(time, 2.0, 3.6));
  const a1MorphToWindow = easeInOutQuart(progressIn(time, 4.7, 6.5));

  // Act 2 (6.5 - 15.0s)
  const a2Enter = easeOutExpo(progressIn(time, 6.5, 8.2));
  const a2MaskWave = easeInOutCubic(progressIn(time, 9.2, 11.4));
  const a2VaultRise = springOvershoot(progressIn(time, 10.6, 12.8));
  const a2ExitFlip = easeInOutQuart(progressIn(time, 13.8, 15.0));

  // Act 3 (15.0 - 24.0s)
  const a3Enter = easeOutExpo(progressIn(time, 15.0, 16.8));
  const a3StreamFlow = progressIn(time, 16.2, 22.8);
  const a3BudgetRaw = progressIn(time, 17.5, 21.8);
  // Nonlinear 413 spike and elastic pullback
  const a3BudgetPct =
    a3BudgetRaw < 0.65
      ? 35 + easeOutExpo(a3BudgetRaw / 0.65) * 60
      : 95 - easeOutExpo((a3BudgetRaw - 0.65) / 0.35) * 37;
  const a3OverGuard = a3BudgetRaw >= 0.48 && a3BudgetRaw <= 0.72;
  const a3ExitMorph = easeInOutQuart(progressIn(time, 22.8, 24.0));

  // Act 4 (24.0 - 33.0s)
  const a4Enter = easeOutExpo(progressIn(time, 24.0, 25.5));
  const a4DiffApply = springOvershoot(progressIn(time, 26.8, 28.5));
  const a4TermPass = easeOutExpo(progressIn(time, 28.4, 30.2));
  const a4WebArc = easeInOutQuart(progressIn(time, 29.5, 32.0));
  const a4CameraPanX = -18 * Math.sin(progressIn(time, 25.0, 32.5) * Math.PI);

  // Act 5 (33.0 - 39.5s)
  const a5SplitAnticipation = progressIn(time, 33.0, 33.5);
  const a5Split = springOvershoot(progressIn(time, 33.4, 35.2));
  const a5Lane1 = easeOutExpo(progressIn(time, 34.4, 36.8));
  const a5Lane2 = easeInOutCubic(progressIn(time, 34.2, 36.4));
  const a5Lane3 = easeOutExpo(progressIn(time, 34.6, 37.3));
  const a5DockCollapse = easeInOutQuart(progressIn(time, 37.6, 39.5));

  // Act 6 (39.5 - 45.0s)
  const a6Ripple = easeOutExpo(progressIn(time, 39.5, 42.5));
  const a6Lockup = easeOutExpo(progressIn(time, 40.1, 42.2));

  // Ambient drifting caustic coordinates tied continuously to master clock
  const orbAX = 18 + Math.sin(time * 0.35) * 14;
  const orbAY = 24 + Math.cos(time * 0.28) * 12;
  const orbBX = 78 + Math.cos(time * 0.31) * 14;
  const orbBY = 68 + Math.sin(time * 0.24) * 12;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[120] flex flex-col items-center justify-center bg-[#091411]/82 p-3 backdrop-blur-2xl sm:p-6"
        role="dialog"
        aria-modal="true"
        aria-label="OpenLumind 45秒客户端概念宣传片"
      >
        {/* Top Cinema Bar */}
        <div className="mb-3 flex w-full max-w-6xl items-center justify-between gap-3 text-white">
          <div className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/10 backdrop-blur-md">
              <BrandGlyph className="h-6 w-6" />
            </span>
            <div>
              <p className="font-display text-sm font-bold tracking-tight">
                OpenLumind Desktop Client · 45s 概念宣传片原型
              </p>
              <p className="font-mono text-[11px] text-emerald-200/80">
                {currentAct.name} — {currentAct.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 font-mono text-xs text-white transition-colors hover:bg-white/20"
              aria-label={muted ? "开启音效" : "静音"}
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5 text-emerald-300" />}
              <span className="hidden sm:inline">{muted ? "静音" : "玻璃音效"}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/15 bg-white/10 text-white transition-colors hover:bg-white/20"
              aria-label="退出宣传片预览"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 16:9 Cinema Stage */}
        <div className="relative aspect-video w-full max-w-6xl overflow-hidden rounded-[26px] border border-white/60 bg-[#f4f7f6] text-[#0c1a16] shadow-[0_40px_120px_rgba(0,0,0,0.65)]">
          {/* Continuous Daylight Optical Caustics Background */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background: `
                radial-gradient(circle 480px at ${orbAX}% ${orbAY}%, rgba(77, 224, 169, 0.28), transparent 70%),
                radial-gradient(circle 520px at ${orbBX}% ${orbBY}%, rgba(126, 214, 245, 0.24), transparent 70%),
                linear-gradient(155deg, #f8fbfa 0%, #edf4f1 100%)
              `,
            }}
          />

          {/* Subtle Studio Specular Sweep */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 w-1/3 skew-x-[-20deg] bg-gradient-to-r from-transparent via-white/55 to-transparent"
            style={{
              left: `${((time * 18) % 160) - 35}%`,
              opacity: 0.45,
            }}
          />

          {/* ==================== ACT 1: 0.0 - 6.5s ==================== */}
          {time < 6.8 && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center p-6"
              style={{
                opacity: time > 6.1 ? 1 - progressIn(time, 6.1, 6.8) : 1,
              }}
            >
              {/* Morphing App Icon -> Desktop Window Container */}
              <div
                className="liquid-glass relative flex flex-col items-center justify-center overflow-hidden"
                style={{
                  width: `${112 + a1MorphToWindow * 620}px`,
                  height: `${112 + a1MorphToWindow * 310}px`,
                  borderRadius: `${28 - a1MorphToWindow * 6}px`,
                  transform: `scale(${0.86 + a1RingIn * 0.14})`,
                }}
              >
                {/* Window Chrome fades in during morph */}
                <div
                  className="absolute inset-x-0 top-0 flex items-center justify-between border-b border-[#0c1a16]/8 bg-white/55 px-4 py-2.5"
                  style={{ opacity: a1MorphToWindow }}
                >
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#ff5f57]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#febc2e]" />
                    <span className="h-2.5 w-2.5 rounded-full bg-[#28c840]" />
                  </div>
                  <span className="font-mono text-[10px] font-semibold text-[#4a615a]">
                    ~/Applications/OpenLumind.app
                  </span>
                  <span className="rounded-full bg-[#0f9678]/12 px-2 py-0.5 font-mono text-[9px] font-bold text-[#065241]">
                    v1.0.0
                  </span>
                </div>

                {/* Torus Ring + Vertical Prism Assembly */}
                <div
                  className="relative flex items-center justify-center"
                  style={{
                    transform: `scale(${1 - a1MorphToWindow * 0.35}) translateY(${-a1MorphToWindow * 12}px)`,
                  }}
                >
                  <svg className="h-20 w-20" viewBox="0 0 80 80" fill="none">
                    <defs>
                      <linearGradient id="film-jade" x1="10" y1="10" x2="70" y2="70" gradientUnits="userSpaceOnUse">
                        <stop offset="0%" stopColor="#1bc49c" />
                        <stop offset="100%" stopColor="#096c56" />
                      </linearGradient>
                    </defs>
                    <circle
                      cx="30"
                      cy="41"
                      r="14"
                      stroke="url(#film-jade)"
                      strokeWidth="6.5"
                      style={{
                        transformOrigin: "30px 41px",
                        transform: `translate(${(1 - a1RingIn) * -36}px, ${(1 - a1RingIn) * 20}px) rotate(${(1 - a1RingIn) * -65}deg) scale(${0.6 + a1RingIn * 0.4})`,
                        opacity: clamp01(a1RingIn * 1.4),
                      }}
                    />
                    <rect
                      x="51"
                      y="18"
                      width="8.5"
                      height="44"
                      rx="4.25"
                      fill="url(#film-jade)"
                      style={{
                        transformOrigin: "55px 40px",
                        transform: `translateY(${(1 - a1BarIn) * -42}px) scaleY(${0.4 + a1BarIn * 0.6})`,
                        opacity: clamp01(a1BarIn * 1.4),
                      }}
                    />
                  </svg>
                </div>

                {/* Morphing Title inside expanding desktop frame */}
                <div
                  className="mt-2 text-center"
                  style={{
                    opacity: a1TitleIn * (1 - a1MorphToWindow * 0.15),
                    transform: `translateY(${(1 - a1TitleIn) * 16}px)`,
                  }}
                >
                  <p className="font-display text-2xl font-extrabold tracking-tight text-[#0c1a16] sm:text-3xl">
                    OpenLumind
                  </p>
                  <p className="mt-1 font-mono text-xs font-medium text-[#456159]">
                    本地优先的 macOS Agent + IDE 桌面应用
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* ==================== ACT 2: 6.5 - 15.0s ==================== */}
          {time >= 6.2 && time < 15.4 && (
            <div
              className="absolute inset-0 flex items-center justify-center p-6 sm:p-10"
              style={{
                opacity:
                  time < 6.8
                    ? progressIn(time, 6.2, 6.8)
                    : time > 14.5
                      ? 1 - progressIn(time, 14.5, 15.4)
                      : 1,
                perspective: "1200px",
              }}
            >
              <div
                className="grid w-full max-w-4xl items-center gap-6 md:grid-cols-[minmax(0,1.25fr)_minmax(0,0.9fr)]"
                style={{
                  transform: `scale(${0.92 + a2Enter * 0.08}) rotateY(${a2ExitFlip * -24}deg)`,
                  transformStyle: "preserve-3d",
                }}
              >
                {/* Left: Client Model Settings Frosted Drawer */}
                <div className="liquid-glass rounded-3xl p-6">
                  <div className="flex items-center justify-between border-b border-[#0c1a16]/8 pb-3">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-primary" />
                      <span className="font-display text-sm font-bold">模型设置 · 自定义云端直连</span>
                    </div>
                    <span className="rounded-full bg-[#0f9678]/12 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#065241]">
                      client → your model
                    </span>
                  </div>

                  <div className="mt-4 space-y-3 font-mono text-xs">
                    <div className="frosted-well rounded-xl px-3.5 py-2.5">
                      <p className="text-[10px] text-[#647b74]">UPSTREAM BASE URL</p>
                      <p className="mt-0.5 font-semibold text-[#0c1a16]">
                        https://api.anthropic.com/v1
                      </p>
                    </div>

                    <div className="rounded-xl border border-primary/30 bg-white/85 px-3.5 py-2.5 shadow-xs">
                      <div className="flex items-center justify-between">
                        <p className="text-[10px] text-[#647b74]">API SECRET KEY</p>
                        <span className="text-[10px] font-bold text-primary">
                          {a2MaskWave > 0.45 ? "界面永不回显明文" : "输入凭据"}
                        </span>
                      </div>
                      <p className="mt-1 font-semibold tracking-wider text-[#064e3e]">
                        {a2MaskWave < 0.25
                          ? "sk-ant-api03-9f2a••••••"
                          : a2MaskWave < 0.6
                            ? "•••••••••••••-•••"
                            : "••••••••（已保存）"}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-[#0f9678] px-3 py-1 text-[11px] font-semibold text-white">
                        <Lock className="h-3 w-3" />
                        macOS Keychain
                      </span>
                      <span className="rounded-full border border-[#0c1a16]/12 bg-white px-3 py-1 text-[11px] font-semibold text-[#0c1a16]">
                        chmod 0600 原子索引
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right: 3D Crystal Vault Core */}
                <div
                  className="liquid-glass relative overflow-hidden rounded-3xl p-4"
                  style={{
                    transform: `translateY(${(1 - a2VaultRise) * 28}px) scale(${0.9 + a2VaultRise * 0.1})`,
                    opacity: clamp01(a2VaultRise * 1.2),
                  }}
                >
                  <img
                    src="/visuals/light-vault-glass.jpg"
                    alt="0600 Keychain Vault"
                    className="h-44 w-full rounded-2xl object-cover"
                  />
                  <div className="mt-3 text-center">
                    <p className="font-display text-lg font-extrabold text-[#0c1a16]">
                      密钥只留你的 Mac
                    </p>
                    <p className="mt-0.5 text-xs text-[#506660]">
                      不托管账号 · 探测走网关 `_probe_key` 安全代发
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== ACT 3: 15.0 - 24.0s ==================== */}
          {time >= 14.8 && time < 24.4 && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center p-6 sm:p-10"
              style={{
                opacity:
                  time < 15.5
                    ? progressIn(time, 14.8, 15.5)
                    : time > 23.4
                      ? 1 - progressIn(time, 23.4, 24.4)
                      : 1,
                transform: `scale(${0.94 + a3Enter * 0.06 + a3ExitMorph * 0.08})`,
              }}
            >
              <div className="mb-4 text-center">
                <span className="liquid-pill inline-flex items-center gap-2 rounded-full px-3.5 py-1 font-mono text-[11px] font-bold text-[#065241]">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[#10b981]" />
                  随包本地大脑网关 · localhost:8787 · 零 Docker
                </span>
                <h3 className="mt-2 font-display text-2xl font-extrabold text-[#0c1a16] sm:text-3xl">
                  控制上下文，才稳得住长任务
                </h3>
              </div>

              <div className="grid w-full max-w-4xl items-center gap-5 md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1.15fr)]">
                {/* Left Inputs */}
                <div className="space-y-2.5">
                  {[
                    { label: "144 项本机工具表", tag: "tools: 144" },
                    { label: "2,046 条本地知识切片", tag: "knowledge" },
                    { label: "89 项技能按模式去重", tag: "Ask / Plan / Edit" },
                  ].map((item, idx) => {
                    const itemIn = easeOutExpo(progressIn(time, 15.6 + idx * 0.28, 17.0 + idx * 0.28));
                    return (
                      <div
                        key={item.label}
                        className="liquid-pill flex items-center justify-between rounded-2xl px-4 py-3"
                        style={{
                          transform: `translateX(${(1 - itemIn) * -28}px)`,
                          opacity: itemIn,
                        }}
                      >
                        <span className="text-xs font-bold text-[#0c1a16]">{item.label}</span>
                        <span className="rounded-full bg-[#0f9678]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#065241]">
                          {item.tag}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {/* Animated Bezier Optical Conduits */}
                <svg className="hidden h-36 w-20 md:block" viewBox="0 0 80 140" fill="none">
                  {[24, 70, 116].map((y, idx) => (
                    <g key={y}>
                      <path
                        d={`M 2 ${y} C 36 ${y}, 44 70, 78 70`}
                        stroke="rgba(15,150,120,0.22)"
                        strokeWidth="2.5"
                      />
                      <circle
                        r="4"
                        fill="#10b981"
                        cx={2 + ((a3StreamFlow * 3 + idx * 0.33) % 1) * 76}
                        cy={y + (70 - y) * easeInOutCubic((a3StreamFlow * 3 + idx * 0.33) % 1)}
                      />
                    </g>
                  ))}
                </svg>

                {/* Right: Gateway Core + 413 Budget Guard */}
                <div className="liquid-glass overflow-hidden rounded-3xl p-4">
                  <div className="relative h-28 overflow-hidden rounded-2xl">
                    <img
                      src="/visuals/light-gateway-crystal.jpg"
                      alt="Gateway Core"
                      className="h-full w-full object-cover"
                    />
                    <div className="absolute bottom-2 left-2 rounded-full bg-white/85 px-2.5 py-0.5 font-mono text-[10px] font-bold text-[#065241] backdrop-blur-md">
                      LOCAL BRAIN :8787
                    </div>
                  </div>

                  {/* Elastic 413 Context Budget Meter */}
                  <div className="mt-3 rounded-2xl border border-white/85 bg-white/75 p-3">
                    <div className="flex items-center justify-between font-mono text-[11px]">
                      <span className="font-semibold text-[#4e645e]">上下文预算守卫</span>
                      <span className={a3OverGuard ? "font-bold text-amber-600" : "font-bold text-[#065241]"}>
                        {Math.round(a3BudgetPct)}% {a3OverGuard ? "· 413 自动压缩" : "· 稳态"}
                      </span>
                    </div>
                    <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#0c1a16]/10">
                      <div
                        className={`h-full rounded-full transition-colors ${
                          a3OverGuard ? "bg-amber-500" : "bg-gradient-to-r from-[#0f9678] to-[#4de0a9]"
                        }`}
                        style={{ width: `${a3BudgetPct}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== ACT 4: 24.0 - 33.0s ==================== */}
          {time >= 23.8 && time < 33.4 && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center p-5 sm:p-8"
              style={{
                opacity:
                  time < 24.4
                    ? progressIn(time, 23.8, 24.4)
                    : time > 32.5
                      ? 1 - progressIn(time, 32.5, 33.4)
                      : 1,
                transform: `translateX(${a4CameraPanX}px) scale(${0.95 + a4Enter * 0.05})`,
              }}
            >
              <div className="mb-4 text-center">
                <h3 className="font-display text-2xl font-extrabold text-[#0c1a16] sm:text-3xl">
                  工具跑在你的 Mac · 搜索自己出公网
                </h3>
              </div>

              <div className="grid w-full max-w-5xl gap-4 md:grid-cols-3">
                {/* Card 1: Local File Diff */}
                <div className="liquid-glass rounded-3xl p-5">
                  <div className="flex items-center justify-between">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0f9678]/12 text-primary">
                      <FileCode2 className="h-4 w-4" />
                    </span>
                    <span className="font-mono text-[10px] font-bold text-accent">files.rs</span>
                  </div>
                  <p className="mt-3 text-sm font-extrabold text-[#0c1a16]">本机工作区落盘</p>
                  <div className="mt-3 rounded-xl border border-[#0f9678]/25 bg-white/85 p-3 font-mono text-[10px]">
                    <p className="text-rose-600 line-through">- model.stream(ctx)</p>
                    <p className="mt-1 font-semibold text-[#065241]">
                      + withRetry(model.stream)
                    </p>
                    <div
                      className="mt-2 inline-flex items-center gap-1 rounded-full bg-[#0f9678] px-2.5 py-0.5 text-white"
                      style={{
                        transform: `scale(${0.85 + a4DiffApply * 0.15})`,
                        opacity: a4DiffApply,
                      }}
                    >
                      <Check className="h-3 w-3" /> 已写入 Mac 磁盘
                    </div>
                  </div>
                </div>

                {/* Card 2: Terminal & Tests */}
                <div className="liquid-glass rounded-3xl p-5">
                  <div className="flex items-center justify-between">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0f9678]/12 text-primary">
                      <Terminal className="h-4 w-4" />
                    </span>
                    <span className="font-mono text-[10px] font-bold text-accent">terminal.rs</span>
                  </div>
                  <p className="mt-3 text-sm font-extrabold text-[#0c1a16]">本地终端真实验收</p>
                  <div className="mt-3 rounded-xl border border-white/85 bg-white/80 p-3 font-mono text-[10px] space-y-1.5">
                    <p className="text-[#4a615a]">$ npm test &amp;&amp; cargo test</p>
                    <p
                      className="font-bold text-[#065241]"
                      style={{ opacity: a4TermPass }}
                    >
                      ✓ Node: {Math.round(3974 * a4TermPass).toLocaleString()} / 3,974 passed
                    </p>
                    <p
                      className="font-bold text-[#065241]"
                      style={{ opacity: a4TermPass }}
                    >
                      ✓ Rust: {Math.round(688 * a4TermPass)} passed · 0 failed
                    </p>
                  </div>
                </div>

                {/* Card 3: Browser Bridge + Direct Internet */}
                <div className="liquid-glass rounded-3xl p-5">
                  <div className="flex items-center justify-between">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#0f9678]/12 text-primary">
                      <Globe2 className="h-4 w-4" />
                    </span>
                    <span className="font-mono text-[10px] font-bold text-accent">Direct Web</span>
                  </div>
                  <p className="mt-3 text-sm font-extrabold text-[#0c1a16]">浏览器桥 &amp; 直连公网</p>
                  <div className="mt-3 rounded-xl border border-white/85 bg-white/80 p-3 font-mono text-[10px]">
                    <p className="text-[#4a615a]">web_search / openlumind_browser</p>
                    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#0c1a16]/10">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#0f9678] to-[#52d6f4]"
                        style={{ width: `${a4WebArc * 100}%` }}
                      />
                    </div>
                    <p className="mt-2 font-semibold text-[#065241]">
                      客户端直接出公网 · 不经云端中转
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ==================== ACT 5: 33.0 - 39.5s ==================== */}
          {time >= 32.8 && time < 39.8 && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center p-6"
              style={{
                opacity: time > 39.2 ? 1 - progressIn(time, 39.2, 39.8) : 1,
              }}
            >
              {/* Main Window shrinking into Dock after parallel lanes complete */}
              <div
                className="liquid-glass w-full max-w-4xl rounded-3xl p-6"
                style={{
                  transform: `translateY(${a5DockCollapse * 185}px) scale(${
                    (1 - a5SplitAnticipation * 0.04) * (1 - a5DockCollapse * 0.84)
                  })`,
                  opacity: 1 - a5DockCollapse * 0.65,
                }}
              >
                <div className="flex items-center justify-between border-b border-[#0c1a16]/8 pb-3">
                  <div className="flex items-center gap-2">
                    <Layers3 className="h-4 w-4 text-primary" />
                    <span className="font-display text-base font-extrabold text-[#0c1a16]">
                      Subagent 3 路并行协作 → 汇总交付
                    </span>
                  </div>
                  <span className="rounded-full bg-[#0f9678]/12 px-3 py-0.5 font-mono text-[10px] font-bold text-[#065241]">
                    SQLite 会话持久化
                  </span>
                </div>

                <div className="mt-4 grid gap-3 md:grid-cols-3">
                  {[
                    { icon: Search, title: "死代码扫描", pct: a5Lane1 },
                    { icon: GitMerge, title: "冲突与快照校验", pct: a5Lane2 },
                    { icon: ShieldAlert, title: "边界与权限审计", pct: a5Lane3 },
                  ].map((lane, idx) => {
                    const Icon = lane.icon;
                    const pctVal = Math.round(lane.pct * 100);
                    return (
                      <div
                        key={lane.title}
                        className="rounded-2xl border border-white/90 bg-white/80 p-4"
                        style={{
                          transform: `translateY(${(1 - a5Split) * 18}px) scale(${0.92 + a5Split * 0.08})`,
                          transitionDelay: `${idx * 40}ms`,
                        }}
                      >
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-1.5 text-xs font-bold text-[#0c1a16]">
                            <Icon className="h-3.5 w-3.5 text-primary" />
                            {lane.title}
                          </span>
                          <span className="font-mono text-[10px] font-bold text-accent">
                            {pctVal}%
                          </span>
                        </div>
                        <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-[#0c1a16]/8">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#0f9678] to-[#4de0a9]"
                            style={{ width: `${pctVal}%` }}
                          />
                        </div>
                        <p className="mt-2 flex items-center gap-1 font-mono text-[10px] text-[#065241]">
                          <CheckCircle2 className="h-3 w-3 text-primary" />
                          {pctVal >= 100 ? "结论已汇总待核准" : "并行执行中..."}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* macOS Dock Bar at bottom during minimize */}
              <div
                className="liquid-pill absolute bottom-5 flex items-center gap-3 rounded-2xl px-4 py-2"
                style={{
                  opacity: clamp01(a5DockCollapse * 2.2),
                  transform: `translateY(${(1 - clamp01(a5DockCollapse * 2)) * 20}px)`,
                }}
              >
                <BrandGlyph className="h-8 w-8" />
                <div className="font-mono text-[11px]">
                  <p className="font-bold text-[#0c1a16]">关闭窗口隐藏到后台 · Dock 一键唤回</p>
                  <p className="text-[#4e645e]">Cmd+Q 退出即完整回收 :8787 网关进程</p>
                </div>
              </div>
            </div>
          )}

          {/* ==================== ACT 6: 39.5 - 45.0s ==================== */}
          {time >= 39.3 && (
            <div
              className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center"
              style={{ opacity: progressIn(time, 39.3, 40.3) }}
            >
              {/* Expanding Mint Glass Ripple */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-full border border-[#0f9678]/35"
                style={{
                  width: `${120 + a6Ripple * 420}px`,
                  height: `${120 + a6Ripple * 420}px`,
                  opacity: (1 - a6Ripple) * 0.7,
                }}
              />

              <div
                style={{
                  transform: `scale(${0.92 + a6Lockup * 0.08}) translateY(${(1 - a6Lockup) * 14}px)`,
                  opacity: a6Lockup,
                }}
                className="flex flex-col items-center"
              >
                <BrandGlyph className="h-20 w-20 drop-shadow-[0_18px_35px_rgba(15,150,120,0.32)]" />
                <h2 className="mt-5 font-display text-4xl font-extrabold tracking-tight text-[#0c1a16] sm:text-5xl">
                  OpenLumind
                </h2>
                <p className="mt-2.5 text-base font-medium text-[#435b54] sm:text-lg">
                  把 Agent 装进你的桌面工作区，把密钥与控制权留在你的 Mac
                </p>

                <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
                  <span className="liquid-pill inline-flex items-center gap-2 rounded-full px-4 py-1.5 font-mono text-xs font-bold text-[#064e3e]">
                    <FolderOpen className="h-3.5 w-3.5 text-primary" />
                    ~/Applications/OpenLumind.app
                  </span>
                  <span className="liquid-pill inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono text-xs font-semibold text-[#064e3e]">
                    <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                    v1.0.0 · Apple Silicon
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Subtle Cinema Watermark Overlay */}
          <div className="pointer-events-none absolute left-5 top-4 flex items-center gap-2 font-mono text-[10px] font-semibold text-[#4d645d]/80">
            <Cpu className="h-3 w-3 text-primary" />
            <span>OPENLUMIND CLIENT FILM · {time.toFixed(1)}s / 45.0s</span>
          </div>
        </div>

        {/* Interactive Scrubber & Act Chapters */}
        <div className="mt-4 w-full max-w-6xl rounded-2xl border border-white/15 bg-white/10 p-3.5 text-white backdrop-blur-xl">
          {/* Chapter Pills */}
          <div className="mb-3 flex flex-wrap gap-1.5">
            {ACTS.map((act) => {
              const isCurrent = act.id === currentAct.id;
              return (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => jumpTo(act.start + 0.05)}
                  className={`cursor-pointer rounded-full px-3 py-1 font-mono text-[10px] transition-all ${
                    isCurrent
                      ? "bg-[#13ad8a] font-bold text-white shadow-sm"
                      : "bg-white/10 text-white/75 hover:bg-white/20 hover:text-white"
                  }`}
                >
                  {act.name}
                </button>
              );
            })}
          </div>

          {/* Controls + Scrubber */}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => {
                if (time >= TOTAL_DURATION) setTime(0);
                setPlaying((p) => !p);
              }}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-white px-4 text-xs font-bold text-[#0c1a16] transition-transform hover:scale-105 active:scale-95"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
              {playing ? "暂停" : time >= TOTAL_DURATION ? "重播" : "播放"}
            </button>

            <button
              type="button"
              onClick={() => {
                jumpTo(0);
                setPlaying(true);
              }}
              className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-white/10 text-white hover:bg-white/20"
              aria-label="从头播放"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>

            <input
              type="range"
              min={0}
              max={TOTAL_DURATION}
              step={0.05}
              value={time}
              onChange={(e) => {
                setPlaying(false);
                jumpTo(Number(e.target.value));
              }}
              aria-label="宣传片播放进度"
              className="h-1.5 min-w-[180px] flex-1 cursor-pointer appearance-none rounded-full bg-white/25 accent-[#4de0a9]"
            />

            <span className="font-mono text-xs text-emerald-200">
              {time.toFixed(1)}s / 45.0s
            </span>

            <div className="flex items-center gap-1 rounded-full bg-white/10 p-0.5">
              {([0.75, 1, 1.5] as const).map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setSpeed(spd)}
                  className={`cursor-pointer rounded-full px-2.5 py-1 font-mono text-[10px] font-semibold ${
                    speed === spd ? "bg-white text-[#0c1a16]" : "text-white/75 hover:text-white"
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
