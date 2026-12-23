/**
 * 设置页宿主装配型页签的渲染器映射（模型 / 记忆 / SSH / 代理 / 诊断 / REA）。
 * 从 App.tsx 拆出以控制单文件体积；懒加载边界保持不变。
 */

import { lazy, Suspense, type ReactNode } from "react";
import type { AppKernel } from "@/app/bootstrap";
import { DiagnosticsView } from "@/features/diagnostics";
import { MemoryRulesView } from "@/features/memory";
import { ProxyPanel } from "@/features/proxy";
import { SshPanel } from "@/features/ssh";

const LazyModelsSettingsView = lazy(() =>
  import("@/features/models/ModelDialog").then((m) => ({ default: m.ModelsSettingsView })),
);
export const LazyReaPanel = lazy(() =>
  import("@/features/rea/ReaPanel").then((m) => ({ default: m.ReaPanel })),
);

function SettingsFallback({ label }: { label: string }) {
  return (
    <div className="flex flex-1 items-center justify-center p-6 text-[12.5px] text-[var(--ol-muted)]">
      正在按需加载 {label}...
    </div>
  );
}

export function buildCustomSettingsRenderers(
  kernel: AppKernel,
  t: (key: string) => string,
): Readonly<Record<string, () => ReactNode>> {
  return {
    models: () => (
      <Suspense fallback={<SettingsFallback label={t("settings.tab.models.title")} />}>
        <LazyModelsSettingsView
          store={kernel.modelStore}
          gatewayClient={kernel.gatewayClient}
          onRefreshModels={kernel.refreshModels}
        />
      </Suspense>
    ),
    memory: () => <MemoryRulesView store={kernel.memoryStore} />,
    ssh: () => <SshPanel store={kernel.sshStore} />,
    proxy: () => <ProxyPanel store={kernel.proxyStore} />,
    diagnostics: () => <DiagnosticsView store={kernel.diagnosticsStore} />,
    "rea-module": () => (
      <Suspense fallback={<SettingsFallback label={t("settings.tab.rea-module.title")} />}>
        <LazyReaPanel store={kernel.reaStore} />
      </Suspense>
    ),
    rea: () => (
      <Suspense fallback={<SettingsFallback label={t("workbench.tab.rea")} />}>
        <LazyReaPanel store={kernel.reaStore} />
      </Suspense>
    ),
  };
}
