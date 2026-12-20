import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import pkg from "./package.json";
import desktop from "./src-tauri/tauri.conf.json";

const COMPUTED_IMPORT_RE = /import\(\s*[^"'`)\s]/;

// Packages reachable from three / globe.gl / 3d-force-graph so they stay in
// `vendor-3d` and never leak back into the startup `vendor` chunk.
const THREE_3D_PACKAGES = new Set([
  "@babel/runtime",
  "@turf/boolean-point-in-polygon",
  "@turf/helpers",
  "@turf/invariant",
  "@tweenjs/tween.js",
  "@types/geojson",
  "3d-force-graph",
  "accessor-fn",
  "d3-array",
  "d3-color",
  "d3-delaunay",
  "d3-format",
  "d3-geo",
  "d3-geo-voronoi",
  "d3-interpolate",
  "d3-octree",
  "d3-scale",
  "d3-scale-chromatic",
  "d3-selection",
  "d3-time",
  "d3-time-format",
  "d3-tricontour",
  "data-bind-mapper",
  "delaunator",
  "earcut",
  "float-tooltip",
  "frame-ticker",
  "globe.gl",
  "h3-js",
  "index-array-by",
  "internmap",
  "kapsule",
  "lodash-es",
  "point-in-polygon-hao",
  "polished",
  "preact",
  "robust-predicates",
  "simplesignal",
  "three",
  "three-conic-polygon-geometry",
  "three-forcegraph",
  "three-geojson-geometry",
  "three-globe",
  "three-render-objects",
  "three-slippy-map-globe",
  "three-spritetext",
  "tinycolor2",
]);

function getNodeModulePackageName(id: string): string | null {
  const norm = id.replace(/\\/g, "/");
  const idx = norm.lastIndexOf("node_modules/");
  if (idx === -1) return null;
  const rest = norm.slice(idx + 13);
  const seg = rest.split("/");
  const first = seg[0];
  if (!first) return null;
  if (first.startsWith("@") && seg[1]) {
    return `${first}/${seg[1]}`;
  }
  return first;
}

/**
 * Build-time invariant: forbid any emitted chunk from containing a runtime-computed
 * `import(...)` specifier, which would fail to resolve in Tauri's WebView.
 */
function dynamicImportGuard(): Plugin {
  return {
    name: "dynamic-import-guard",
    generateBundle(_options, bundle) {
      for (const [fileName, chunk] of Object.entries(bundle)) {
        if (chunk.type !== "chunk") continue;
        // Guard our own app chunks (entries and chunks containing src-next modules);
        // third-party vendor/monaco chunks may contain internal dynamic loader helpers.
        const isAppChunk =
          chunk.isEntry ||
          chunk.moduleIds.some((m) => m.replace(/\\/g, "/").includes("/src-next/"));
        if (!isAppChunk) continue;
        if (COMPUTED_IMPORT_RE.test(chunk.code)) {
          throw new Error(
            `[dynamic-import-guard] ${fileName} contains a runtime-computed import(...) specifier — ` +
              "the bundler could not resolve it statically. Refusing to emit broken chunk.",
          );
        }
      }
    },
  };
}

const srcNextRoot = decodeURIComponent(new URL("./src-next", import.meta.url).pathname);
const distNextOutDir = decodeURIComponent(new URL("./dist-next", import.meta.url).pathname);

export default defineConfig(() => {
  return {
    root: srcNextRoot,
    // Do not inherit sibling .env files or the app-wide public directory.
    envDir: false,
    publicDir: "public",
    base: "./",
    clearScreen: false,
    resolve: {
      alias: {
        "@": srcNextRoot,
      },
    },
    define: {
      // Only public update endpoints cross into the client, not the complete shell config.
      __OPENLUMIND_UPDATE_ENDPOINTS__: JSON.stringify(desktop.plugins.updater?.endpoints ?? []),
      __APP_VERSION__: JSON.stringify(pkg.version),
      __FRONTEND_TRACK__: JSON.stringify("next"),
    },
    plugins: [
      react(),
      tailwindcss(),
      dynamicImportGuard(),
    ],
    worker: {
      format: "es",
    },
    server: {
      port: 5175,
      strictPort: true,
      host: "127.0.0.1",
      fs: {
        allow: [
          srcNextRoot,
          decodeURIComponent(new URL("./node_modules", import.meta.url).pathname),
        ],
      },
    },
    // 静态预览与 Tauri dev 的开发服务器分开，避免两者同时运行时抢占同一端口。
    preview: {
      host: "127.0.0.1",
      port: 5176,
      strictPort: true,
    },
    build: {
      target: "es2022",
      outDir: distNextOutDir,
      emptyOutDir: true,
      minify: false,
      chunkSizeWarningLimit: 3200,
      rollupOptions: {
        input: {
          main: decodeURIComponent(new URL("./src-next/index.html", import.meta.url).pathname),
        },
        output: {
          manualChunks(id) {
            if (id.includes("vite/preload-helper")) {
              return "vendor";
            }
            const pkgName = getNodeModulePackageName(id);
            if (!pkgName) return;

            if (pkgName === "monaco-editor") {
              // Let Vite/Rolldown split monaco-editor and its language modes into on-demand chunks
              // so preload-helper is not hoisted into a forced `monaco` chunk on cold start.
              return;
            }
            if (pkgName.startsWith("@xterm/")) {
              return "vendor-terminal";
            }
            if (THREE_3D_PACKAGES.has(pkgName)) {
              return "vendor-3d";
            }
            if (
              pkgName === "react" ||
              pkgName === "react-dom" ||
              pkgName === "scheduler" ||
              pkgName.startsWith("@radix-ui/")
            ) {
              return "vendor";
            }
          },
        },
      },
    },
  };
});
