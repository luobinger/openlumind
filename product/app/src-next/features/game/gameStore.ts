/**
 * Game 资产与脚手架状态管理存储（纯 TS，脱离 React）。
 * 兼容 `useSyncExternalStore`，通过 `GameIpcPort` 依赖注入对接 `core/ipc` `game` / `gameAssets` / `spriteSheet` 域。
 * 依赖边界：仅依赖 `core/ipc`、`shared/disposable` 与 `shared/icons/icons3d`；
 * 严禁导入 `three` / `3d-force-graph` / `globe.gl` 或其他 `features/*`。
 */

import { ipc } from "../../core/ipc";
import type { Animation, IpcCommandArgs, JsonValue } from "../../core/ipc";
import { DisposableStore, type Disposable } from "../../shared/disposable";
import type { Icon3dName } from "../../shared/icons/icons3d";

export interface GameIpcPort {
  scaffold(args: IpcCommandArgs<"game_scaffold">): Promise<string>;
  generate3d(args: IpcCommandArgs<"generate_3d">): Promise<JsonValue>;
  generateSound(args: IpcCommandArgs<"generate_sound">): Promise<JsonValue>;
  generateMusic(args: IpcCommandArgs<"generate_music">): Promise<JsonValue>;
  generateVoice(args: IpcCommandArgs<"generate_voice">): Promise<JsonValue>;
  generateTexture(args: IpcCommandArgs<"generate_texture">): Promise<JsonValue>;
  alignSpriteSheet(args: IpcCommandArgs<"align_sprite_sheet">): Promise<JsonValue>;
}

export function createDefaultGameIpcPort(): GameIpcPort {
  return {
    scaffold: (args) => ipc.game.scaffold(args),
    generate3d: (args) => ipc.gameAssets.generate3d(args),
    generateSound: (args) => ipc.gameAssets.generateSound(args),
    generateMusic: (args) => ipc.gameAssets.generateMusic(args),
    generateVoice: (args) => ipc.gameAssets.generateVoice(args),
    generateTexture: (args) => ipc.gameAssets.generateTexture(args),
    alignSpriteSheet: (args) => ipc.spriteSheet.alignSpriteSheet(args),
  };
}

export interface GameTemplateMeta {
  readonly id: string;
  readonly title: string;
  readonly engine: "threejs" | "phaser" | "godot" | "pixijs" | "babylonjs" | "kaboom" | "playcanvas" | "canvas2d";
  readonly dimension: "2D" | "3D";
  readonly icon3d: Icon3dName;
  readonly summary: string;
}

export const BUILTIN_GAME_TEMPLATES: readonly GameTemplateMeta[] = [
  { id: "three-arena", title: "3D 低模竞技场", engine: "threejs", dimension: "3D", icon3d: "globe", summary: "Three.js 轨道视角 + 光照舞台" },
  { id: "three-platformer", title: "3D 平台跳跃", engine: "threejs", dimension: "3D", icon3d: "rocket", summary: "物理碰撞 + 角色控制原型" },
  { id: "babylon-showcase", title: "PBR 材质展厅", engine: "babylonjs", dimension: "3D", icon3d: "sparkle", summary: "PBR 贴图与环境光预览" },
  { id: "playcanvas-racing", title: "3D 竞速赛道", engine: "playcanvas", dimension: "3D", icon3d: "compass", summary: "实体组件与镜头追踪" },
  { id: "phaser-roguelike", title: "2D 地牢肉鸽", engine: "phaser", dimension: "2D", icon3d: "shield", summary: "Tilemap + Sprite Sheet 动画" },
  { id: "pixi-card-battler", title: "2D 卡牌对战", engine: "pixijs", dimension: "2D", icon3d: "trophy", summary: "高清粒子与卡牌动效" },
  { id: "kaboom-arcade", title: "街机像素射击", engine: "kaboom", dimension: "2D", icon3d: "target", summary: "轻量弹幕与音效联动" },
  { id: "godot-metroidvania", title: "横版动作原型", engine: "godot", dimension: "2D", icon3d: "microchip", summary: "状态机与骨骼序列帧" },
] as const;

export type GameAssetKind = "3d" | "sound" | "music" | "voice" | "texture";
export type GameJobStatus = "queued" | "running" | "done" | "failed";

export interface GameAssetJob {
  readonly id: string;
  readonly kind: GameAssetKind;
  readonly name: string;
  readonly promptOrText: string;
  readonly status: GameJobStatus;
  readonly createdAt: number;
  readonly result?: JsonValue;
  readonly error?: string;
}

export interface SpriteSheetJob {
  readonly id: string;
  readonly rawRel: string;
  readonly destRel: string;
  readonly gridCols: number;
  readonly gridRows: number;
  readonly status: GameJobStatus;
  readonly result?: JsonValue;
  readonly error?: string;
}

export interface GameSceneMetadata {
  readonly templateId: string;
  readonly stageMode: "idle" | "loading-3d" | "webgl-3d" | "fallback-2d";
  readonly fallbackReason: string | null;
  readonly previewAssetName: string | null;
}

export interface GameStoreState {
  readonly templates: readonly GameTemplateMeta[];
  readonly selectedTemplateId: string;
  readonly scaffoldStatus: "idle" | "running" | "done" | "failed";
  readonly scaffoldOutput: string | null;
  readonly assetJobs: readonly GameAssetJob[];
  readonly spriteJobs: readonly SpriteSheetJob[];
  readonly sceneMeta: GameSceneMetadata;
  readonly error: string | null;
}

export interface GenerateAssetRequest {
  readonly kind: GameAssetKind;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly workspace: string;
  readonly name: string;
  readonly promptOrText: string;
  readonly style?: string | null;
  readonly model?: string | null;
  readonly duration?: number | null;
  readonly voice?: string | null;
  readonly resolution?: number | null;
}

export interface AlignSpriteSheetRequest {
  readonly root: string;
  readonly rawRel: string;
  readonly destRel: string;
  readonly gridCols: number;
  readonly gridRows: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly anchor: string;
  readonly pixelArt: boolean;
  readonly animations: Animation[];
  readonly deleteRaw: boolean;
}

export interface GameStore extends Disposable {
  getSnapshot(): GameStoreState;
  subscribe(listener: () => void): () => void;
  selectTemplate(templateId: string): void;
  setStageMode(mode: GameSceneMetadata["stageMode"], fallbackReason?: string | null): void;
  scaffoldProject(args: { workspace: string; name: string; engine?: string }): Promise<string>;
  enqueueAndGenerateAsset(req: GenerateAssetRequest): Promise<GameAssetJob>;
  alignSpriteSheet(req: AlignSpriteSheetRequest): Promise<SpriteSheetJob>;
}

export function createGameStore(port: GameIpcPort = createDefaultGameIpcPort()): GameStore {
  const disposables = new DisposableStore();
  const listeners = new Set<() => void>();
  let jobCounter = 0;

  let state: GameStoreState = {
    templates: BUILTIN_GAME_TEMPLATES,
    selectedTemplateId: BUILTIN_GAME_TEMPLATES[0]!.id,
    scaffoldStatus: "idle",
    scaffoldOutput: null,
    assetJobs: [],
    spriteJobs: [],
    sceneMeta: {
      templateId: BUILTIN_GAME_TEMPLATES[0]!.id,
      stageMode: "idle",
      fallbackReason: null,
      previewAssetName: null,
    },
    error: null,
  };

  function emit(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  function setState(patch: Partial<GameStoreState>): void {
    if (disposables.isDisposed) {
      return;
    }
    state = { ...state, ...patch };
    emit();
  }

  function getSnapshot(): GameStoreState {
    return state;
  }

  function subscribe(listener: () => void): () => void {
    if (disposables.isDisposed) {
      return () => {};
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  function selectTemplate(templateId: string): void {
    const exists = state.templates.some((t) => t.id === templateId);
    if (!exists) {
      throw new Error(`未知游戏模板：${templateId}`);
    }
    setState({
      selectedTemplateId: templateId,
      sceneMeta: {
        ...state.sceneMeta,
        templateId,
      },
      error: null,
    });
  }

  function setStageMode(mode: GameSceneMetadata["stageMode"], fallbackReason: string | null = null): void {
    setState({
      sceneMeta: {
        ...state.sceneMeta,
        stageMode: mode,
        fallbackReason,
      },
    });
  }

  async function scaffoldProject(args: { workspace: string; name: string; engine?: string }): Promise<string> {
    const selected = state.templates.find((t) => t.id === state.selectedTemplateId) ?? state.templates[0]!;
    const engine = args.engine || selected.engine;
    setState({ scaffoldStatus: "running", error: null });
    try {
      const output = await port.scaffold({
        engine,
        name: args.name,
        workspace: args.workspace,
      });
      setState({
        scaffoldStatus: "done",
        scaffoldOutput: output,
      });
      return output;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setState({ scaffoldStatus: "failed", error: message });
      throw err;
    }
  }

  async function enqueueAndGenerateAsset(req: GenerateAssetRequest): Promise<GameAssetJob> {
    jobCounter += 1;
    const jobId = `asset-job-${jobCounter}`;
    const queuedJob: GameAssetJob = {
      id: jobId,
      kind: req.kind,
      name: req.name,
      promptOrText: req.promptOrText,
      status: "running",
      createdAt: Date.now(),
    };
    setState({
      assetJobs: [queuedJob, ...state.assetJobs],
      error: null,
    });

    try {
      let result: JsonValue;
      switch (req.kind) {
        case "3d":
          result = await port.generate3d({
            baseUrl: req.baseUrl,
            apiKey: req.apiKey,
            workspace: req.workspace,
            prompt: req.promptOrText,
            name: req.name,
            style: req.style ?? null,
            model: req.model ?? null,
          });
          break;
        case "sound":
          result = await port.generateSound({
            baseUrl: req.baseUrl,
            apiKey: req.apiKey,
            workspace: req.workspace,
            prompt: req.promptOrText,
            name: req.name,
            duration: req.duration ?? null,
          });
          break;
        case "music":
          result = await port.generateMusic({
            baseUrl: req.baseUrl,
            apiKey: req.apiKey,
            workspace: req.workspace,
            prompt: req.promptOrText,
            name: req.name,
            duration: req.duration ?? null,
          });
          break;
        case "voice":
          result = await port.generateVoice({
            baseUrl: req.baseUrl,
            apiKey: req.apiKey,
            workspace: req.workspace,
            text: req.promptOrText,
            name: req.name,
            voice: req.voice ?? null,
          });
          break;
        case "texture":
          result = await port.generateTexture({
            baseUrl: req.baseUrl,
            apiKey: req.apiKey,
            workspace: req.workspace,
            prompt: req.promptOrText,
            name: req.name,
            resolution: req.resolution ?? null,
          });
          break;
      }

      const doneJob: GameAssetJob = {
        ...queuedJob,
        status: "done",
        result,
      };
      setState({
        assetJobs: state.assetJobs.map((j) => (j.id === jobId ? doneJob : j)),
        sceneMeta: {
          ...state.sceneMeta,
          previewAssetName: req.name,
        },
      });
      return doneJob;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failedJob: GameAssetJob = {
        ...queuedJob,
        status: "failed",
        error: message,
      };
      setState({
        assetJobs: state.assetJobs.map((j) => (j.id === jobId ? failedJob : j)),
        error: message,
      });
      throw err;
    }
  }

  async function alignSpriteSheet(req: AlignSpriteSheetRequest): Promise<SpriteSheetJob> {
    jobCounter += 1;
    const jobId = `sprite-job-${jobCounter}`;
    const runningJob: SpriteSheetJob = {
      id: jobId,
      rawRel: req.rawRel,
      destRel: req.destRel,
      gridCols: req.gridCols,
      gridRows: req.gridRows,
      status: "running",
    };
    setState({
      spriteJobs: [runningJob, ...state.spriteJobs],
      error: null,
    });

    try {
      const result = await port.alignSpriteSheet(req);
      const doneJob: SpriteSheetJob = {
        ...runningJob,
        status: "done",
        result,
      };
      setState({
        spriteJobs: state.spriteJobs.map((j) => (j.id === jobId ? doneJob : j)),
      });
      return doneJob;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const failedJob: SpriteSheetJob = {
        ...runningJob,
        status: "failed",
        error: message,
      };
      setState({
        spriteJobs: state.spriteJobs.map((j) => (j.id === jobId ? failedJob : j)),
        error: message,
      });
      throw err;
    }
  }

  disposables.add({
    dispose() {
      listeners.clear();
    },
  });

  return {
    getSnapshot,
    subscribe,
    selectTemplate,
    setStageMode,
    scaffoldProject,
    enqueueAndGenerateAsset,
    alignSpriteSheet,
    dispose: () => disposables.dispose(),
  };
}
