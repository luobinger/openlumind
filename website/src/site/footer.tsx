import { Command, ExternalLink } from "lucide-react";
import { BrandLockup } from "../components/brand-mark";

const links = [
  { href: "PRODUCT.md", label: "产品说明" },
  { href: "INDEX.md", label: "项目索引" },
  { href: "design/README.md", label: "设计文档" },
];

const anchors = [
  { href: "#workbench", label: "交互工作台" },
  { href: "#features", label: "能力实验室" },
  { href: "#architecture", label: "双平面架构" },
  { href: "#workflow", label: "并行工作流" },
];

export function Footer({ onOpenPalette }: { onOpenPalette: () => void }) {
  return (
    <footer className="relative overflow-hidden border-t border-white/80 bg-white/50 backdrop-blur-2xl">
      <div className="container-page relative py-16">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,0.8fr)_minmax(0,0.8fr)]">
          <div className="max-w-md">
            <BrandLockup />
            <p className="mt-5 text-sm leading-relaxed text-[#506660]">
              本地优先的 macOS Agent + IDE。把你自选的模型接入本地工作区，把凭据、工具与控制权牢牢留在自己的机器上。
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <div className="liquid-pill inline-flex items-center gap-2 rounded-full px-3.5 py-1.5">
                <span className="relative flex h-2 w-2" aria-hidden="true">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#10b981] opacity-60" />
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-[#0f9678]" />
                </span>
                <span className="font-mono text-[11px] font-semibold text-[#065241]">
                  keys on device · tools on device
                </span>
              </div>

              <button
                type="button"
                onClick={onOpenPalette}
                className="frosted-well inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1.5 font-mono text-[11px] font-semibold text-[#485f58] transition-colors hover:border-primary/35 hover:bg-white hover:text-primary"
              >
                <Command className="h-3 w-3" />
                ⌘K 命令面板
              </button>
            </div>
          </div>

          <nav aria-label="站内导航">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[#6a8079]">
              探索
            </p>
            <ul className="mt-4 space-y-2.5">
              {anchors.map((item) => (
                <li key={item.href}>
                  <a
                    href={item.href}
                    className="text-sm font-medium text-[#4d635d] transition-colors hover:text-accent"
                  >
                    {item.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <nav aria-label="页脚文档">
            <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.2em] text-[#6a8079]">
              工程文档
            </p>
            <ul className="mt-4 space-y-2.5">
              {links.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-[#4d635d] transition-colors hover:text-accent"
                  >
                    {link.label}
                    <ExternalLink className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div
          aria-hidden="true"
          className="pointer-events-none mt-12 select-none overflow-hidden text-center font-display text-[clamp(3.2rem,11vw,9rem)] font-extrabold leading-none tracking-[-0.05em] text-[#0c1a16]/[0.04]"
        >
          OPENLUMIND
        </div>

        <div className="mt-6 flex flex-col gap-2 border-t border-[#0c1a16]/[0.07] pt-6 text-xs text-[#5d736c] sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 OpenLumind · v1.0.0 Desktop Baseline</p>
          <p className="font-mono font-medium">LOCAL-FIRST · BYO MODEL · 0600 KEYCHAIN VAULT</p>
        </div>
      </div>
    </footer>
  );
}
