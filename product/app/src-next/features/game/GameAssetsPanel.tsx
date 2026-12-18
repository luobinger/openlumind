/**
 * Game 资产与 Three.js 懒加载舞台面板（React）。
 * 左侧：8 套内置游戏模板（带 3D WebP 图标）与资产生成控制台；
 * 右侧：3D 场景舞台按需调用 `loadThreeRuntime()` 动态懒加载 `three`（WebGL 不可用或上下文丢失自动降级为 2D 卡片预览）。
 * 严禁顶层静态导入 `three` / `3d-force-graph` / `globe.gl`！
 * 全部颜色消费 `tokens.css` 语义变量（零硬编码十六进制），外包 `<ErrorBoundary scope="game-panel" />`。
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ErrorBoundary } from "../../shared/ErrorBoundary";
import { getIcon3dUrl } from "../../shared/icons/icons3d";
import { Badge, Button, Separator } from "../../shared/ui";
import {
  createGameStore,
  type GameAssetKind,
  type GameStore,
} from "./gameStore";

export type ThreeRuntimeModule = typeof import("three");

export interface GameAssetsPanelProps {
  readonly store?: GameStore;
  readonly workspace?: string;
  readonly apiKey?: string;
  readonly baseUrl?: string;
  readonly loadThree?: () => Promise<{ three: ThreeRuntimeModule }>;
}

const defaultLoadThree = async (): Promise<{ three: ThreeRuntimeModule }> => {
  const three = await import("three");
  return { three };
};

function isWebGLSupported(): boolean {
  if (typeof document === "undefined") {
    return false;
  }
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      canvas.getContext("webgl2") ||
        canvas.getContext("webgl") ||
        canvas.getContext("experimental-webgl"),
    );
  } catch {
    return false;
  }
}

function GameAssetsPanelContent({
  store,
  workspace = "",
  apiKey = "",
  baseUrl = "",
  loadThree = defaultLoadThree,
}: GameAssetsPanelProps) {
  const ownedStore = useMemo(() => store ?? createGameStore(), [store]);
  const ownsStore = store === undefined;

  useEffect(() => {
    return () => {
      if (ownsStore) {
        ownedStore.dispose();
      }
    };
  }, [ownedStore, ownsStore]);

  const snapshot = useSyncExternalStore(
    ownedStore.subscribe,
    ownedStore.getSnapshot,
    ownedStore.getSnapshot,
  );

  const [projectName, setProjectName] = useState("lumind-game-demo");
  const [assetKind, setAssetKind] = useState<GameAssetKind>("3d");
  const [assetName, setAssetName] = useState("hero_prop");
  const [assetPrompt, setAssetPrompt] = useState("low-poly stylized crystal monolith");
  const [stageActivated, setStageActivated] = useState(true);

  const stageHostRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);

  const selectedTemplate = useMemo(
    () =>
      snapshot.templates.find((t) => t.id === snapshot.selectedTemplateId) ??
      snapshot.templates[0]!,
    [snapshot.templates, snapshot.selectedTemplateId],
  );

  useEffect(() => {
    if (!stageActivated) {
      ownedStore.setStageMode("fallback-2d", "3D 舞台已暂停");
      return;
    }

    let cancelled = false;
    let renderer: {
      setSize(width: number, height: number): void;
      render(scene: unknown, camera: unknown): void;
      dispose(): void;
      domElement: HTMLCanvasElement;
    } | null = null;
    let frameId = 0;
    let canvasEl: HTMLCanvasElement | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      if (!cancelled) {
        ownedStore.setStageMode("fallback-2d", "WebGL 上下文丢失，已自动降级为 2D 卡片舞台");
      }
    };

    async function mountThreeStage() {
      if (!isWebGLSupported()) {
        ownedStore.setStageMode("fallback-2d", "当前环境不支持 WebGL，已降级为 2D 卡片舞台");
        return;
      }

      ownedStore.setStageMode("loading-3d", null);
      try {
        const runtime = await loadThree();
        if (cancelled) return;
        const THREE = runtime.three;
        const canvasHost = canvasHostRef.current;
        const stageHost = stageHostRef.current;
        if (!canvasHost || !stageHost) return;

        const width = Math.max(240, stageHost.clientWidth || 320);
        const height = Math.max(180, stageHost.clientHeight || 220);

        const activeRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        renderer = activeRenderer;
        activeRenderer.setSize(width, height);
        const domElement = activeRenderer.domElement;
        canvasEl = domElement;
        domElement.addEventListener("webglcontextlost", handleContextLost);

        // 仅操作 Three.js 专属空容器，严禁触碰 React 托管的 sibling 覆盖层
        canvasHost.replaceChildren(domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
        camera.position.set(2.2, 1.8, 3.0);
        camera.lookAt(0, 0, 0);

        const geometry = new THREE.BoxGeometry(1, 1, 1);
        const material = new THREE.MeshNormalMaterial();
        const mesh = new THREE.Mesh(geometry, material);
        scene.add(mesh);

        if (typeof ResizeObserver !== "undefined") {
          resizeObserver = new ResizeObserver((entries) => {
            if (cancelled || !renderer) return;
            const entry = entries[0];
            const nextW = Math.max(
              240,
              Math.round(entry?.contentRect.width || stageHost.clientWidth || 320),
            );
            const nextH = Math.max(
              180,
              Math.round(entry?.contentRect.height || stageHost.clientHeight || 220),
            );
            renderer.setSize(nextW, nextH);
            camera.aspect = nextW / nextH;
            camera.updateProjectionMatrix();
          });
          resizeObserver.observe(stageHost);
        }

        ownedStore.setStageMode("webgl-3d", null);

        const renderLoop = () => {
          if (cancelled || !renderer) return;
          mesh.rotation.y += 0.01;
          mesh.rotation.x += 0.005;
          renderer.render(scene, camera);
          frameId = requestAnimationFrame(renderLoop);
        };
        renderLoop();
      } catch (err) {
        if (!cancelled) {
          const reason = err instanceof Error ? err.message : String(err);
          ownedStore.setStageMode("fallback-2d", `3D 舞台初始化失败：${reason}`);
        }
      }
    }

    void mountThreeStage();

    return () => {
      cancelled = true;
      if (frameId) {
        cancelAnimationFrame(frameId);
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      if (canvasEl) {
        canvasEl.removeEventListener("webglcontextlost", handleContextLost);
        canvasEl.remove();
      }
      if (renderer) {
        renderer.dispose();
      }
    };
  }, [ownedStore, stageActivated, selectedTemplate.id]);

  const handleScaffold = () => {
    void ownedStore
      .scaffoldProject({
        workspace,
        name: projectName,
        engine: selectedTemplate.engine,
      })
      .catch(() => {});
  };

  const handleGenerateAsset = () => {
    void ownedStore
      .enqueueAndGenerateAsset({
        kind: assetKind,
        baseUrl,
        apiKey,
        workspace,
        name: assetName,
        promptOrText: assetPrompt,
      })
      .catch(() => {});
  };

  return (
    <div
      data-testid="game-assets-panel"
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(280px, 1.1fr) minmax(260px, 1fr)",
        gap: "12px",
        padding: "12px",
        color: "var(--text-primary)",
        fontSize: "13px",
      }}
    >
      {/* 左侧：8 套模板 + 资产生成控制台 */}
      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <strong style={{ fontSize: "13px" }}>Game 模板与资产管线</strong>
          <Badge variant="accent">{snapshot.templates.length} 套内置模板</Badge>
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: "6px",
          }}
        >
          {snapshot.templates.map((tpl) => {
            const active = tpl.id === snapshot.selectedTemplateId;
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => ownedStore.selectTemplate(tpl.id)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "6px 8px",
                  textAlign: "left",
                  borderRadius: "var(--ol-radius)",
                  border: active
                    ? "1px solid var(--accent)"
                    : "1px solid var(--border-subtle)",
                  background: active ? "var(--surface-selected)" : "var(--surface-card)",
                  color: "var(--text-primary)",
                  cursor: "pointer",
                }}
              >
                <img
                  src={getIcon3dUrl(tpl.icon3d)}
                  alt=""
                  width={20}
                  height={20}
                  style={{ flexShrink: 0, objectFit: "contain" }}
                />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: "12px", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {tpl.title}
                  </div>
                  <div style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                    {tpl.engine} · {tpl.dimension}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <Separator />

        {/* 脚手架创建 */}
        <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
          <input
            type="text"
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            placeholder="项目名称"
            style={{
              flex: 1,
              padding: "6px 8px",
              borderRadius: "var(--ol-radius)",
              border: "1px solid var(--border-subtle)",
              background: "var(--surface-card)",
              color: "var(--text-primary)",
              fontSize: "12px",
            }}
          />
          <Button
            size="sm"
            variant="primary"
            disabled={snapshot.scaffoldStatus === "running"}
            onClick={handleScaffold}
          >
            {snapshot.scaffoldStatus === "running" ? "生成中..." : "创建脚手架"}
          </Button>
        </div>

        {/* 资产生成表单 */}
        <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
          <div style={{ display: "flex", gap: "6px" }}>
            <select
              value={assetKind}
              onChange={(e) => setAssetKind(e.target.value as GameAssetKind)}
              style={{
                padding: "6px 8px",
                borderRadius: "var(--ol-radius)",
                border: "1px solid var(--border-subtle)",
                background: "var(--surface-card)",
                color: "var(--text-primary)",
                fontSize: "12px",
              }}
            >
              <option value="3d">3D 模型</option>
              <option value="texture">PBR 贴图</option>
              <option value="sound">音效 SFX</option>
              <option value="music">背景音乐</option>
              <option value="voice">角色配音</option>
            </select>
            <input
              type="text"
              value={assetName}
              onChange={(e) => setAssetName(e.target.value)}
              placeholder="资产名"
              style={{
                flex: 1,
                padding: "6px 8px",
                borderRadius: "var(--ol-radius)",
                border: "1px solid var(--border-subtle)",
                background: "var(--surface-card)",
                color: "var(--text-primary)",
                fontSize: "12px",
              }}
            />
          </div>
          <div style={{ display: "flex", gap: "6px" }}>
            <input
              type="text"
              value={assetPrompt}
              onChange={(e) => setAssetPrompt(e.target.value)}
              placeholder="描述提示词或配音文本"
              style={{
                flex: 1,
                padding: "6px 8px",
                borderRadius: "var(--ol-radius)",
                border: "1px solid var(--border-subtle)",
                background: "var(--surface-card)",
                color: "var(--text-primary)",
                fontSize: "12px",
              }}
            />
            <Button size="sm" variant="ghost" onClick={handleGenerateAsset}>
              生成资产
            </Button>
          </div>
        </div>

        {/* 资产生成队列 */}
        {snapshot.assetJobs.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>资产生成队列</span>
            {snapshot.assetJobs.slice(0, 5).map((job) => (
              <div
                key={job.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  padding: "4px 8px",
                  borderRadius: "var(--ol-radius)",
                  border: "1px solid var(--border-subtle)",
                  background: "var(--surface-soft)",
                  fontSize: "12px",
                }}
              >
                <span>
                  [{job.kind}] {job.name}
                </span>
                <Badge
                  variant={
                    job.status === "done"
                      ? "success"
                      : job.status === "failed"
                        ? "danger"
                        : "accent"
                  }
                >
                  {job.status}
                </Badge>
              </div>
            ))}
          </div>
        )}

        {snapshot.error && (
          <div
            role="alert"
            style={{
              padding: "6px 8px",
              borderRadius: "var(--ol-radius)",
              border: "1px solid var(--ol-danger-border)",
              background: "var(--ol-danger-bg)",
              color: "var(--ol-danger)",
              fontSize: "12px",
            }}
          >
            {snapshot.error}
          </div>
        )}
      </div>

      {/* 右侧：Three.js 懒加载舞台（失败/不可用自动降级 2D 卡片预览） */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "8px",
          padding: "10px",
          borderRadius: "var(--ol-radius)",
          border: "1px solid var(--border-subtle)",
          background: "var(--surface-card)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <strong style={{ fontSize: "12px" }}>场景预览舞台</strong>
            <Badge
              variant={
                snapshot.sceneMeta.stageMode === "webgl-3d"
                  ? "success"
                  : snapshot.sceneMeta.stageMode === "fallback-2d"
                    ? "warning"
                    : "default"
              }
            >
              {snapshot.sceneMeta.stageMode}
            </Badge>
          </div>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setStageActivated((v) => !v)}
          >
            {stageActivated ? "暂停舞台" : "加载 3D 舞台"}
          </Button>
        </div>

        <div
          ref={stageHostRef}
          style={{
            position: "relative",
            minHeight: "200px",
            borderRadius: "var(--ol-radius)",
            border: "1px solid var(--border-subtle)",
            background: "var(--surface-soft)",
            overflow: "hidden",
          }}
        >
          {/* Three.js 专属空容器：严禁在此节点内放置任何 React 子元素 */}
          <div
            ref={canvasHostRef}
            data-testid="game-3d-canvas-host"
            style={{
              position: "absolute",
              inset: 0,
              pointerEvents: snapshot.sceneMeta.stageMode === "webgl-3d" ? "auto" : "none",
            }}
          />
          {/* React 专属 2D 降级/加载覆盖层（独立 sibling 图层） */}
          {snapshot.sceneMeta.stageMode !== "webgl-3d" && (
            <div
              data-testid="game-2d-fallback-stage"
              style={{
                position: "relative",
                zIndex: 1,
                minHeight: "200px",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: "8px",
                padding: "16px",
                textAlign: "center",
                pointerEvents: "auto",
              }}
            >
              <img
                src={getIcon3dUrl(selectedTemplate.icon3d)}
                alt=""
                width={48}
                height={48}
              />
              <strong style={{ fontSize: "13px" }}>{selectedTemplate.title}</strong>
              <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                {selectedTemplate.summary}
              </span>
              {snapshot.sceneMeta.fallbackReason && (
                <span style={{ fontSize: "11px", color: "var(--ol-warning)" }}>
                  {snapshot.sceneMeta.fallbackReason}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function GameAssetsPanel(props: GameAssetsPanelProps) {
  return (
    <ErrorBoundary scope="game-panel">
      <GameAssetsPanelContent {...props} />
    </ErrorBoundary>
  );
}
