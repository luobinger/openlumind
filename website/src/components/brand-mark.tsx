import { useId } from "react";

export function BrandGlyph({ className = "h-8 w-8" }: { className?: string }) {
  const uid = useId().replace(/:/g, "");
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`${uid}-bg`} x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#1bc49c" />
          <stop offset="55%" stopColor="#0e8f72" />
          <stop offset="100%" stopColor="#075948" />
        </linearGradient>
        <linearGradient id={`${uid}-shine`} x1="20" y1="1" x2="20" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="rgba(255,255,255,0.45)" />
          <stop offset="100%" stopColor="rgba(255,255,255,0)" />
        </linearGradient>
        <linearGradient id={`${uid}-bar`} x1="29" y1="9" x2="29" y2="31" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#c4ffdf" />
        </linearGradient>
      </defs>
      <rect
        x="1"
        y="1"
        width="38"
        height="38"
        rx="11"
        fill={`url(#${uid}-bg)`}
      />
      <rect
        x="1.5"
        y="1.5"
        width="37"
        height="37"
        rx="10.5"
        fill={`url(#${uid}-shine)`}
        stroke="rgba(255,255,255,0.35)"
        strokeWidth="1"
      />
      <circle
        cx="15"
        cy="20.5"
        r="7.1"
        stroke="#ffffff"
        strokeWidth="3.5"
      />
      <rect
        x="26.4"
        y="9.4"
        width="4.2"
        height="21.2"
        rx="2.1"
        fill={`url(#${uid}-bar)`}
      />
    </svg>
  );
}

export function BrandLockup({ compact = false }: { compact?: boolean }) {
  return (
    <a
      href="#main"
      className="group inline-flex shrink-0 cursor-pointer items-center gap-2.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      aria-label="OpenLumind 首页"
    >
      <span className="relative transition-transform duration-300 ease-out group-hover:scale-105 group-hover:-rotate-3">
        <BrandGlyph className="h-8 w-8 drop-shadow-[0_6px_14px_rgba(15,150,120,0.28)]" />
      </span>
      {!compact && (
        <span className="font-display text-[1.15rem] font-bold tracking-[-0.03em] text-[#0c1a16]">
          <span className="font-medium text-[#526c65]">open</span>
          <span>lumind</span>
        </span>
      )}
    </a>
  );
}
