import { useEffect, useState } from "react";
import { MotionConfig } from "framer-motion";
import { SiteHeader } from "./site/site-header";
import { Hero, type IdeMode } from "./site/hero";
import { TrustBar } from "./site/trust-bar";
import { Features } from "./site/features";
import { Architecture } from "./site/architecture";
import { Workflow } from "./site/workflow";
import { Download } from "./site/download";
import { Footer } from "./site/footer";
import { CommandPalette } from "./components/command-palette";
import { LiquidCanvas } from "./components/liquid-canvas";
import { ClientPromoFilm } from "./promo/ClientPromoFilm";

export default function App() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [filmOpen, setFilmOpen] = useState(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("film") === "1"
  );
  const [ideMode, setIdeMode] = useState<IdeMode>("Ask");
  const [archScenario, setArchScenario] = useState(0);
  const [workflowRunSignal, setWorkflowRunSignal] = useState(0);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative min-h-screen bg-[#f4f7f6] text-[#0c1a16] antialiased">
        {/* Global Ambient Liquid Caustic Layer shining through all Frosted / Liquid Glass panels */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 -z-30 overflow-hidden"
        >
          <div className="caustic-orb-a absolute -left-32 top-[12%] h-[36rem] w-[36rem] rounded-full bg-[radial-gradient(circle,rgba(104,234,189,0.28)_0%,rgba(104,234,189,0)_70%)] blur-3xl" />
          <div className="caustic-orb-b absolute -right-24 top-[42%] h-[42rem] w-[42rem] rounded-full bg-[radial-gradient(circle,rgba(128,214,250,0.28)_0%,rgba(128,214,250,0)_70%)] blur-3xl" />
          <div className="caustic-orb-a absolute bottom-[8%] left-[22%] h-[34rem] w-[34rem] rounded-full bg-[radial-gradient(circle,rgba(32,196,154,0.20)_0%,rgba(32,196,154,0)_70%)] blur-3xl" />
        </div>
        <LiquidCanvas />

        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-full focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white"
        >
          跳到主要内容
        </a>

        <SiteHeader
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenFilm={() => setFilmOpen(true)}
        />

        <main id="main">
          <Hero
            ideMode={ideMode}
            onIdeModeChange={setIdeMode}
            onOpenPalette={() => setPaletteOpen(true)}
            onOpenFilm={() => setFilmOpen(true)}
          />
          <TrustBar />
          <Features />
          <Architecture
            scenarioIndex={archScenario}
            onScenarioChange={setArchScenario}
          />
          <Workflow runSignal={workflowRunSignal} />
          <Download />
        </main>

        <Footer onOpenPalette={() => setPaletteOpen(true)} />

        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          onTriggerIdeMode={(mode) => setIdeMode(mode)}
          onTriggerArchScenario={(idx) => setArchScenario(idx)}
          onTriggerWorkflowRun={() => setWorkflowRunSignal((n) => n + 1)}
          onOpenFilm={() => setFilmOpen(true)}
        />

        <ClientPromoFilm open={filmOpen} onClose={() => setFilmOpen(false)} />
      </div>
    </MotionConfig>
  );
}
