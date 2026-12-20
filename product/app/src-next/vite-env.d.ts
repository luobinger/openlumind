/// <reference types="vite/client" />

declare const __APP_VERSION__: string;
declare const __OPENLUMIND_UPDATE_ENDPOINTS__: readonly string[];
declare const __FRONTEND_TRACK__: string;

declare module "three";

// Monaco NLS packs are side-effect-only ESM files (they assign globalThis._VSCODE_NLS_MESSAGES).
declare module "monaco-editor/esm/nls.messages.zh-cn.js";
