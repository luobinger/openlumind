/**
 * 浏览器预览与演示模式的纯内存示例工作区。
 *
 * 只读写内存 Map：绝不调用磁盘写入、不触碰用户真实项目与目录。
 * - 无桌面宿主时在浏览器预览中默认启用，与原版在线演示页一致。
 * - 桌面隔离包可通过地址栏参数 demo=website 或 demo=desktop 查看示例。
 */

import type { WorkspaceIpcPort } from "../features/workspace/types";
import type { EditorFilePort } from "../features/editor/editorStore";
import type { DirEntry } from "../core/ipc";

export interface DemoProjectSpec {
  readonly id: string;
  readonly root: string;
  readonly dirs: readonly string[];
  readonly files: Readonly<Record<string, string>>;
  readonly open: string;
  readonly prompt: string;
  readonly steps: readonly {
    readonly say: string;
    readonly tool?: { readonly name: string; readonly args: string; readonly output: string };
  }[];
}

export const DEMO_PROJECTS: Readonly<Record<string, DemoProjectSpec>> = Object.freeze({
  website: {
    id: "website",
    root: "/preview/aurora-site",
    dirs: ["assets", "assets/css", "assets/js", "pages"],
    open: "assets/js/site.js",
    prompt: "注册按钮双击会触发两次，帮我找到原因并修复。",
    files: {
      "index.html":
        '<!doctype html>\n<html lang="zh-CN">\n  <head>\n    <meta charset="utf-8" />\n    <title>Aurora — 团队数据看板</title>\n    <link rel="stylesheet" href="/assets/css/site.css" />\n  </head>\n  <body>\n    <header class="nav">\n      <a class="brand" href="/">Aurora</a>\n      <nav>\n        <a href="/pages/pricing.html">价格</a>\n        <a href="/pages/docs.html">文档</a>\n      </nav>\n    </header>\n\n    <main class="hero">\n      <h1>看清你的产品在发生什么</h1>\n      <p>一下午接入事件，当天就能读懂结果。</p>\n      <form id="signup" class="signup">\n        <input type="email" placeholder="you@company.com" required />\n        <button type="submit">免费开始</button>\n      </form>\n    </main>\n\n    <script type="module" src="/assets/js/site.js"></script>\n  </body>\n</html>\n',
      "assets/css/site.css":
        ':root {\n  --ink: #0f172a;\n  --muted: #64748b;\n  --brand: #2563eb;\n  --radius: 12px;\n}\n\nbody {\n  margin: 0;\n  font-family: Inter, system-ui, sans-serif;\n  color: var(--ink);\n}\n\n.hero {\n  max-width: 720px;\n  margin: 96px auto;\n  text-align: center;\n}\n',
      "assets/js/site.js":
        'import { track } from "./analytics.js";\n\nconst form = document.querySelector("#signup");\n\nform?.addEventListener("submit", (event) => {\n  event.preventDefault();\n  const button = form.querySelector("button");\n  if (button.disabled) return;\n  button.disabled = true;\n\n  const email = new FormData(form).get("email");\n\n  await track("signup_submitted", { email });\n\n  form.reset();\n  button.disabled = false;\n});\n',
      "assets/js/analytics.js":
        'const ENDPOINT = "https://api.aurora.example/v1/events";\n\nexport async function track(name, props = {}) {\n  await fetch(ENDPOINT, {\n    method: "POST",\n    headers: { "Content-Type": "application/json" },\n    body: JSON.stringify({ name, props, at: Date.now() }),\n  });\n}\n',
      "pages/pricing.html":
        '<!doctype html>\n<html lang="zh-CN">\n  <head><meta charset="utf-8" /><title>价格 — Aurora</title></head>\n  <body><main class="hero"><h1>简单透明的定价</h1></main></body>\n</html>\n',
      "README.md":
        "# aurora-site\n\n静态营销站点示例：HTML + 一个样式表 + 两个 ES 模块。\n\n```bash\nnpx serve .\n```\n",
    },
    steps: [
      {
        say: "先读一下表单提交处理函数，不改其它文件。",
        tool: {
          name: "read_file",
          args: '{"path":"/preview/aurora-site/assets/js/site.js"}',
          output: "读取 site.js 13 行 · 420 chars\n```js\nform?.addEventListener(\"submit\", (event) => { ... })\n```",
        },
      },
      {
        say: "找到原因了：请求发出前没有禁用按钮，双击会连发两次请求。我会在请求期间加锁并 `await` 完成后再恢复按钮。",
        tool: {
          name: "edit_file",
          args: '{"path":"/preview/aurora-site/assets/js/site.js"}',
          output:
            "编辑 site.js  +7 −1\n```diff\n   const email = new FormData(form).get(\"email\");\n+  const button = form.querySelector(\"button\");\n+  if (button.disabled) return;\n+  button.disabled = true;\n-  track(\"signup_submitted\", { email });\n+  await track(\"signup_submitted\", { email });\n\n   form.reset();\n+  button.disabled = false;\n```",
        },
      },
      {
        say: "已修复。现在处理函数会拒绝重复提交：请求进行中按钮保持禁用，并等待 `track` 完成后才恢复，双击也只会发送一次事件。\n\n- 重复点击被 `if (button.disabled) return;` 拦截\n- 异步上报被 `await` 等待，失败时也能恢复按钮状态\n- 只改动了 `assets/js/site.js` 一个文件",
      },
    ],
  },
  desktop: {
    id: "desktop",
    root: "/preview/notes-desktop",
    dirs: ["src", "src/components", "src-tauri", "src-tauri/src"],
    open: "src-tauri/src/main.rs",
    prompt: "write_note 现在可以写任意路径，把它限制在 ~/notes 目录里。",
    files: {
      "src-tauri/src/main.rs":
        'use std::fs;\nuse std::path::PathBuf;\n\n#[tauri::command]\nfn read_note(path: String) -> Result<String, String> {\n    fs::read_to_string(&path).map_err(|e| e.to_string())\n}\n\n#[tauri::command]\nfn write_note(path: String, body: String) -> Result<(), String> {\n    let file = PathBuf::from(&path);\n    if let Some(parent) = file.parent() {\n        fs::create_dir_all(parent).map_err(|e| e.to_string())?;\n    }\n    fs::write(file, body).map_err(|e| e.to_string())\n}\n\nfn main() {\n    tauri::Builder::default()\n        .invoke_handler(tauri::generate_handler![read_note, write_note])\n        .run(tauri::generate_context!())\n        .expect("failed to start");\n}\n',
      "src-tauri/Cargo.toml":
        '[package]\nname = "notes-desktop"\nversion = "0.3.1"\nedition = "2021"\n\n[dependencies]\ntauri = { version = "2" }\n',
      "src/App.tsx":
        'import { useState } from "react";\nimport { invoke } from "@tauri-apps/api/core";\n\nexport default function App() {\n  const [body, setBody] = useState("");\n  const [path] = useState("~/notes/today.md");\n  const save = () => invoke("write_note", { path, body });\n  return <main><textarea value={body} onChange={e => setBody(e.target.value)} /><button onClick={save}>保存</button></main>;\n}\n',
      "src/components/NoteList.tsx":
        'const notes = ["today.md", "ideas.md", "reading.md"];\nexport function NoteList({ onOpen }: { onOpen: (p: string) => void }) {\n  return <ul>{notes.map(n => <li key={n}><button onClick={() => onOpen(`~/notes/${n}`)}>{n}</button></li>)}</ul>;\n}\n',
      "package.json": '{\n  "name": "notes-desktop",\n  "version": "0.3.1"\n}\n',
      "README.md": "# notes-desktop\n\nReact 前端 + Rust 命令层的桌面笔记示例。\n",
    },
    steps: [
      {
        say: "",
        tool: {
          name: "todo_write",
          args: JSON.stringify({
            todos: [
              { content: "把写入限制在 ~/notes，拒绝 ../ 路径", status: "completed" },
              { content: "为路径穿越补一条回归测试", status: "completed" },
              { content: "跑 cargo test", status: "completed" },
            ],
          }),
          output: "任务计划已更新",
        },
      },
      {
        say: "先读命令实现，确认路径是怎么拼接的。",
        tool: {
          name: "read_file",
          args: '{"path":"/preview/notes-desktop/src-tauri/src/main.rs"}',
          output: "读取 main.rs 22 行\n```rust\nlet file = PathBuf::from(&path);\nfs::write(file, body)\n```",
        },
      },
      {
        say: "这里直接信任了前端传来的路径。加上根目录前缀校验，越出 `~/notes` 直接报错。",
        tool: {
          name: "edit_file",
          args: '{"path":"/preview/notes-desktop/src-tauri/src/main.rs"}',
          output:
            "编辑 main.rs  +5 −1\n```diff\n+    let root = dirs::home_dir().ok_or(\"no home directory\")?.join(\"notes\");\n     let file = PathBuf::from(&path);\n+    if !file.starts_with(&root) {\n+        return Err(format!(\"refusing to write outside {}\", root.display()));\n+    }\n```",
        },
      },
      { say: "三步全部完成。`~/notes` 之外的写入在落盘前就被拒绝，`../` 也爬不出去；回归测试把这两点钉住，测试全部通过。" },
    ],
  },
});

export const DEMO_MODE_KEY = "openlumind.demoWorkspaceMode.v1";

export function getPersistedDemoProjectId(): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const id = localStorage.getItem(DEMO_MODE_KEY);
    return id && DEMO_PROJECTS[id] ? id : null;
  } catch {
    return null;
  }
}

export function setPersistedDemoProjectId(id: string | null): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (id && DEMO_PROJECTS[id]) localStorage.setItem(DEMO_MODE_KEY, id);
    else localStorage.removeItem(DEMO_MODE_KEY);
  } catch {
    // 忽略存储写入异常。
  }
}

export function isDemoWorkspaceEnabled(isTauriRuntime: boolean): boolean {
  try {
    if (typeof location !== "undefined") {
      const params = new URLSearchParams(location.search);
      if (params.get("demoEnabled") === "0") return false;
      const demo = params.get("demo");
      if (demo) return true;
    }
  } catch {
    // URL 解析失败时回退到环境默认判断。
  }
  return !isTauriRuntime || getPersistedDemoProjectId() !== null;
}

export function getRequestedDemoProject(): DemoProjectSpec {
  try {
    const id = typeof location !== "undefined" ? new URLSearchParams(location.search).get("demo") : null;
    const found = id ? DEMO_PROJECTS[id] : undefined;
    if (found) return found;
    if (id === "my-app") return DEMO_PROJECTS["website"]!;
  } catch {
    // 忽略非法查询参数。
  }
  const persisted = getPersistedDemoProjectId();
  if (persisted) return DEMO_PROJECTS[persisted]!;
  return DEMO_PROJECTS["website"]!;
}

export function createMemoryWorkspaceIpc(project: DemoProjectSpec): WorkspaceIpcPort {
  const files = new Map<string, string>(
    Object.entries(project.files).map(([rel, body]) => [`${project.root}/${rel}`, body]),
  );
  const dirs = new Set<string>([
    project.root.slice(0, project.root.lastIndexOf("/")),
    project.root,
    ...project.dirs.map(rel => `${project.root}/${rel}`),
  ]);
  for (const path of files.keys()) {
    let cursor = path.slice(0, path.lastIndexOf("/"));
    while (cursor.startsWith(project.root)) {
      dirs.add(cursor);
      cursor = cursor.slice(0, cursor.lastIndexOf("/"));
    }
  }

  const readDir = async ({ path }: { path: string }): Promise<DirEntry[]> => {
    const prefix = `${path}/`;
    const seen = new Map<string, DirEntry>();
    for (const dir of dirs) {
      if (dir !== path && dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/")) {
        seen.set(dir, { name: dir.slice(prefix.length), path: dir, is_dir: true, ignored: false });
      }
    }
    for (const file of files.keys()) {
      if (file.startsWith(prefix) && !file.slice(prefix.length).includes("/")) {
        seen.set(file, { name: file.slice(prefix.length), path: file, is_dir: false, ignored: false });
      }
    }
    return [...seen.values()].sort((a, b) =>
      a.is_dir === b.is_dir ? a.name.localeCompare(b.name) : a.is_dir ? -1 : 1,
    );
  };

  return {
    ensureAndRegisterWorkspaceRoot: async ({ path }) => path,
    readDir,
    createFile: async ({ path }) => {
      files.set(path, "");
    },
    createDir: async ({ path }) => {
      dirs.add(path);
    },
    renamePath: async ({ from, to }) => {
      const content = files.get(from);
      if (content !== undefined) {
        files.delete(from);
        files.set(to, content);
      }
    },
    trashPath: async ({ path }) => {
      files.delete(path);
      dirs.delete(path);
      return { gone: true, restoreFrom: null } as Awaited<ReturnType<WorkspaceIpcPort["trashPath"]>>;
    },
    deletePath: async ({ path }) => {
      files.delete(path);
      dirs.delete(path);
    },
    fsWatch: async () => {},
    fsUnwatch: async () => {},
    openDirectoryDialog: async () => project.root,
    listenFsChange: async () => () => {},
  };
}

export function createMemoryEditorFilePort(project: DemoProjectSpec): EditorFilePort {
  const files = new Map<string, string>(
    Object.entries(project.files).map(([rel, body]) => [`${project.root}/${rel}`, body]),
  );
  return {
    async readTextFile(path) {
      return files.get(path) ?? "";
    },
    async writeTextFileIfUnchangedHashed({ path, content }) {
      files.set(path, content);
      return "demo-rev";
    },
    async writeTextFile({ path, content }) {
      files.set(path, content);
    },
  };
}
