// 真实浏览器守卫的运行设施：只启动本仓库前端 + 独立无头 Chromium（临时 profile）。
// 不读取用户 Chrome profile，不连接任何真实网关或用户数据。
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import net from "node:net";

function existing(path) {
  try {
    return existsSync(path) && statSync(path).isFile();
  } catch {
    return false;
  }
}

function existingDir(path) {
  try {
    return existsSync(path) && statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function osHome() {
  try {
    return userInfo().homedir;
  } catch {
    return "";
  }
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function numericSuffix(name) {
  const match = /-(\d+)$/.exec(name);
  return match ? Number(match[1]) : 0;
}

function msPlaywrightDirs(home) {
  if (!home) return [];
  return [
    join(home, "Library", "Caches", "ms-playwright"),
    join(home, ".cache", "ms-playwright"),
    join(home, "AppData", "Local", "ms-playwright"),
  ];
}

function cacheRoots() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH) {
    return [process.env.PLAYWRIGHT_BROWSERS_PATH];
  }
  const roots = [
    process.env.XDG_CACHE_HOME ? join(process.env.XDG_CACHE_HOME, "ms-playwright") : "",
    ...msPlaywrightDirs(homedir()),
    // 隔离 HOME 会改写 os.homedir()，但独立无头 Chromium 缓存（ms-playwright）属于工具缓存而非用户 Chrome profile。
    // 仅在未显式指定 PLAYWRIGHT_BROWSERS_PATH 时回退到系统账号 home 下的 ms-playwright 目录。
    ...msPlaywrightDirs(osHome()),
  ];
  return unique(roots);
}

function chromiumCandidates() {
  if (process.env.OPENLUMIND_TEST_CHROMIUM) {
    return [process.env.OPENLUMIND_TEST_CHROMIUM];
  }
  const out = [];
  for (const root of cacheRoots()) {
    if (!existsSync(root)) continue;
    let entries;
    try {
      entries = readdirSync(root).sort((a, b) => numericSuffix(b) - numericSuffix(a));
    } catch {
      continue;
    }
    for (const entry of entries) {
      const base = join(root, entry);
      if (entry.startsWith("chromium_headless_shell-")) {
        out.push(
          join(base, "chrome-headless-shell-mac-arm64", "chrome-headless-shell"),
          join(base, "chrome-headless-shell-mac-x64", "chrome-headless-shell"),
          join(base, "chrome-headless-shell-linux64", "chrome-headless-shell"),
          join(base, "chrome-headless-shell-linux", "chrome-headless-shell"),
          join(base, "chrome-headless-shell-win64", "chrome-headless-shell.exe"),
          join(base, "chrome-headless-shell-win32", "chrome-headless-shell.exe"),
        );
      } else if (entry.startsWith("chromium-")) {
        out.push(
          join(base, "chrome-mac-arm64", "Google Chrome for Testing.app", "Contents", "MacOS", "Google Chrome for Testing"),
          join(base, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
          join(base, "chrome-linux64", "chrome"),
          join(base, "chrome-linux", "chrome"),
          join(base, "chrome-win64", "chrome.exe"),
          join(base, "chrome-win", "chrome.exe"),
        );
      }
    }
  }
  return out;
}

export function findChromiumExecutable() {
  for (const candidate of chromiumCandidates()) {
    if (existing(candidate)) return candidate;
  }
  return null;
}

function expandPlaywrightCandidate(candidate) {
  if (!candidate) return [];
  if (isAbsolute(candidate) && existingDir(candidate)) {
    return [join(candidate, "index.mjs"), join(candidate, "index.js")];
  }
  return [candidate];
}

function playwrightCandidatesFromRoot(root) {
  if (!root) return [];
  return [
    join(root, "playwright-core", "index.mjs"),
    join(root, "@playwright", "cli", "node_modules", "playwright-core", "index.mjs"),
    join(root, "playwright", "index.mjs"),
  ];
}

function playwrightCandidatesFromPath() {
  const pathEnv = process.env.PATH || "";
  if (!pathEnv) return [];
  const names = process.platform === "win32" ? ["playwright-cli.cmd", "playwright-cli"] : ["playwright-cli"];
  const out = [];
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const bin = join(dir, name);
      if (!existing(bin)) continue;
      let target = bin;
      try {
        target = realpathSync(bin);
      } catch {
        continue;
      }
      const pkgDir = dirname(target);
      out.push(
        join(pkgDir, "node_modules", "playwright-core", "index.mjs"),
        join(pkgDir, "node_modules", "playwright", "index.mjs"),
      );
      const prefixModules = join(dirname(dir), "lib", "node_modules");
      out.push(...playwrightCandidatesFromRoot(prefixModules));
    }
  }
  return out;
}

async function importFirst(candidates) {
  for (const raw of unique(candidates)) {
    for (const candidate of expandPlaywrightCandidate(raw)) {
      if (!candidate) continue;
      try {
        const specifier = isAbsolute(candidate) ? pathToFileURL(candidate).href : candidate;
        const mod = await import(specifier);
        if (mod?.chromium?.launch) return mod;
      } catch {
        // 尝试下一个候选位置
      }
    }
  }
  return null;
}

export async function loadPlaywright() {
  if (process.env.OPENLUMIND_PLAYWRIGHT_CORE) {
    return importFirst([process.env.OPENLUMIND_PLAYWRIGHT_CORE]);
  }
  const candidates = ["playwright-core", "playwright"];
  if (process.env.NODE_PATH) {
    for (const root of process.env.NODE_PATH.split(delimiter)) {
      candidates.push(...playwrightCandidatesFromRoot(root));
    }
  }
  // 隔离 HOME 下 npm root -g 看不到 ~/.npmrc 里的 prefix，但 PATH 上的 playwright-cli 仍指向同一份离线依赖。
  candidates.push(...playwrightCandidatesFromPath());
  const prefix = process.env.npm_config_prefix || process.env.NPM_CONFIG_PREFIX || "";
  if (prefix) {
    candidates.push(
      ...playwrightCandidatesFromRoot(join(prefix, "lib", "node_modules")),
      ...playwrightCandidatesFromRoot(join(prefix, "node_modules")),
    );
  }
  let globalRoot = "";
  try {
    globalRoot = execFileSync("npm", ["root", "-g"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    // npm 不可用时退回已知目录
  }
  const roots = unique([
    globalRoot,
    join(homedir(), ".npm-global", "lib", "node_modules"),
    "/opt/homebrew/lib/node_modules",
    "/usr/local/lib/node_modules",
  ]);
  for (const root of roots) {
    candidates.push(...playwrightCandidatesFromRoot(root));
  }
  return importFirst(candidates);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** 启动指向产品源码的 Vite 开发服务器；只监听回环地址与临时端口。 */
export async function startAppServer(appRoot) {
  const { createServer } = await import("vite");
  const { default: react } = await import("@vitejs/plugin-react");
  const { default: tailwindcss } = await import("@tailwindcss/vite");
  const port = await freePort();
  const server = await createServer({
    root: appRoot,
    configFile: false,
    logLevel: "error",
    define: {
      __APP_VERSION__: JSON.stringify("test"),
      __FRONTEND_TRACK__: JSON.stringify("next-test"),
    },
    resolve: {
      alias: { "@": join(appRoot, "src-next") },
      // 防止测试根目录下残留的构建副本（如 target/*）导致 React 被重复实例化。
      dedupe: ["react", "react-dom"],
    },
    // 仅扫描真实入口与测试 harness，避免 Vite dep scanner 扫入 target/ 或 dist*/ 副本目录。
    optimizeDeps: {
      entries: ["src-next/index.html", "test/**/index.html"],
    },
    plugins: [react(), tailwindcss()],
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      fs: { allow: [appRoot] },
    },
  });
  await server.listen();
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => server.close(),
  };
}

/**
 * 一个真实浏览器会话。返回的 page 是新 context 的页面；关闭时清理 context 与浏览器。
 * 浏览器不可用时返回 null（调用方决定跳过并写明原因，而不是伪造通过）。
 */
export async function launchBrowser() {
  const pw = await loadPlaywright();
  const executablePath = findChromiumExecutable();
  if (!pw || !executablePath) {
    return {
      available: false,
      reason: !pw
        ? "playwright-core 不可用（可设置 OPENLUMIND_PLAYWRIGHT_CORE 或确保 playwright-cli 在 PATH）"
        : "未找到独立 Chromium 可执行文件（可设置 OPENLUMIND_TEST_CHROMIUM 或 PLAYWRIGHT_BROWSERS_PATH）",
    };
  }
  const browser = await pw.chromium.launch({ headless: true, executablePath });
  return {
    available: true,
    browser,
    async newPage(viewport = { width: 1440, height: 900 }, init = undefined) {
      const context = await browser.newContext({ viewport, colorScheme: "light" });
      if (init) await context.addInitScript(init);
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      page.on("console", (message) => {
        if (message.type() !== "error") return;
        const locationUrl = message.location?.()?.url ?? "";
        // 开发服务器没有 favicon，浏览器自动请求的 404 与页面行为无关。
        if (locationUrl.endsWith("/favicon.ico")) return;
        errors.push(message.text());
      });
      return { context, page, errors };
    },
    close: () => browser.close(),
  };
}

/** 读取当前焦点元素的简短描述，供键盘/焦点断言使用。 */
export async function activeElement(page) {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el) return null;
    return {
      tag: el.tagName,
      id: el.id || "",
      role: el.getAttribute("role"),
      label: el.getAttribute("aria-label"),
      title: el.getAttribute("title"),
      text: (el.textContent || "").trim().slice(0, 40),
      className: typeof el.className === "string" ? el.className : "",
      mode: el.getAttribute("data-execution-mode"),
      menuAction: el.getAttribute("data-menu-action"),
    };
  });
}
