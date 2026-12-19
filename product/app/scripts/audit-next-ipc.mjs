#!/usr/bin/env node
/**
 * 从业务 CallExpression 反查 SDK 声明。只证明存在静态调用点，不能证明相应分支可达、
 * Tauri 已授权或真机执行成功。先用 verify:ipc 验证当前 Rust 与生成层一致。
 *   node scripts/audit-next-ipc.mjs [--ref 359afd05] [--json]
 */
import { execFileSync } from "node:child_process";
import { dirname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import ts from "typescript";
import { parseGenerateHandler, snakeToCamel } from "./ipc-rust-parser.mjs";

// CompilerHost 的文件名统一用 /，Windows 下也必须和 AST 中的路径一致。
const join = (...parts) => resolve(...parts).split(sep).join("/");
const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(app, "src-next");
const sdk = join(root, "core", "ipc");
const pathOf = (file) => relative(root, file).split(sep).join("/");
const extensions = [".ts", ".tsx", ".mts", ".js", ".jsx", ".mjs"];

// 只读 Git 对象，不切分支或落地临时检出。按字节切分，避免中文导致下一文件偏移。
function readRevision(ref) {
  if (!/^[0-9a-f]{7,40}$/i.test(ref)) throw new Error("--ref 必须是提交 SHA");
  const git = (args, input) =>
    execFileSync("git", args, { cwd: app, input, maxBuffer: 64 * 1024 * 1024 });
  const entries = git(["ls-tree", "-rz", ref, "--", "src-next"]).toString().split("\0")
    .filter((line) => extensions.some((ext) => line.endsWith(ext)))
    .map((line) => {
      const [meta, file] = line.split("\t");
      return { id: meta.split(" ")[2], file: join(app, file) };
    });
  if (!entries.length) throw new Error(`${ref} 缺少 src-next 源码`);
  const bytes = git(["cat-file", "--batch"], entries.map(({ id }) => id + "\n").join(""));
  const sources = new Map();
  let offset = 0;
  for (const { id, file } of entries) {
    const end = bytes.indexOf(10, offset);
    const [hash, kind, size] = bytes.toString("ascii", offset, end).split(" ");
    if (id !== hash || kind !== "blob") throw new Error(`无法读取 ${file}`);
    offset = end + 1 + Number(size);
    sources.set(file, bytes.toString("utf8", end + 1, offset));
    offset++;
  }
  return sources;
}

function createProgram(sources) {
  const config = ts.readConfigFile(join(app, "tsconfig.next.json"), ts.sys.readFile);
  const { options } = ts.convertCompilerOptionsFromJson(config.config.compilerOptions, app);
  options.allowJs = true;
  const host = ts.createCompilerHost(options, true);
  // 历史版本中不存在的模块不能从当前 src-next 补入。
  if (sources) {
    const dirs = new Set([root]);
    for (const path of sources.keys()) {
      for (let dir = dirname(path); dir.startsWith(root + "/"); dir = dirname(dir)) dirs.add(dir);
    }
    const local = (file) => file === root || file.startsWith(root + "/");
    host.fileExists = (file) => local(file) ? sources.has(file) : ts.sys.fileExists(file);
    host.readFile = (file) => local(file) ? sources.get(file) : ts.sys.readFile(file);
    host.directoryExists = (dir) => local(dir) ? dirs.has(dir) : ts.sys.directoryExists(dir);
  }
  const roots = sources ? [...sources.keys()] : ts.sys.readDirectory(root, extensions);
  const program = ts.createProgram(roots, options, host);
  // 类型解析不全会静默漏报别名和插件，尤其是全新工作树没有安装依赖时。
  const errors = [...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
  if (errors.length) throw new Error(ts.formatDiagnostics(errors, host));
  return program;
}

function walk(node, callback) {
  callback(node);
  ts.forEachChild(node, (next) => walk(next, callback));
}

function add(map, key, value) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(value);
}

function sorted(map) {
  return Object.fromEntries([...map.keys()].sort().map((key) => [key, [...map.get(key)].sort()]));
}

// const fn = options.override ?? sdkFn、方法简写和声明了接口类型的默认端口会抹掉原签名。
// 只把别名连接到原声明，后续必须有调用点才计数，避免计入未调用的转交和导出。
function linkAliases(node, checker, links) {
  if (ts.isVariableDeclaration(node) && node.initializer && ts.isIdentifier(node.name)) {
    add(links, node, node.initializer);
  }
  if (!ts.isPropertyAssignment(node) && !ts.isShorthandPropertyAssignment(node)) return;
  const type = checker.getContextualType(node.parent);
  if (!type) return;
  const value = ts.isShorthandPropertyAssignment(node)
    ? checker.getShorthandAssignmentValueSymbol(node)?.valueDeclaration
    : node.initializer;
  if (!value || node.name.text === undefined) return;
  for (const part of type.isUnion() ? type.types : [type]) {
    const property = part.getProperty(node.name.text)?.valueDeclaration;
    if (property) add(links, property, value);
  }
}

function origins(call, checker, links) {
  const visited = new Set();
  function follow(node) {
    if (!node || visited.has(node)) return;
    visited.add(node);
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
      let symbol = checker.getSymbolAtLocation(node);
      if (symbol?.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
      follow(symbol?.valueDeclaration);
    } else if (ts.isPropertyAssignment(node)) {
      follow(node.initializer);
    } else if (ts.isBinaryExpression(node) &&
      [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind)) {
      follow(node.left);
      follow(node.right);
    } else if (ts.isConditionalExpression(node)) {
      follow(node.whenTrue);
      follow(node.whenFalse);
    } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) {
      follow(node.expression);
    }
    for (const link of links.get(node) ?? []) follow(link);
  }
  follow(checker.getResolvedSignature(call)?.getDeclaration());
  follow(call.expression);
  return visited;
}

// 插件按 SDK 包和方法分组。Webview 拖放属于 Tauri 核心事件，不能当成新插件或 Rust 命令。
function nativeMethod(call, checker) {
  const decl = checker.getResolvedSignature(call)?.getDeclaration();
  const module = decl?.getSourceFile().fileName.split("@tauri-apps/")[1];
  if (!module) return;
  const method = decl.name?.text;
  if (module.startsWith("plugin-")) return module.split("/")[0] + "." + method;
  if (method === "onDragDropEvent") return "api/webview.onDragDropEvent";
  // Store.close 继承自 Tauri Resource，声明在 api/core，调用对象却是插件句柄。
  if (method === "close" && ts.isPropertyAccessExpression(call.expression)) {
    const receiver = checker.getTypeAtLocation(call.expression.expression);
    const source = receiver.symbol?.valueDeclaration?.getSourceFile().fileName;
    const pkg = source?.match(/@tauri-apps\/(plugin-[^/]+)\//)?.[1];
    if (pkg) return pkg + ".close";
  }
}

function isInvoker(decl) {
  const source = decl.getSourceFile().fileName;
  if (source === join(sdk, "invoke.ts")) {
    return decl.name?.text === "invokeCommand" || decl.parent?.name?.text === "IpcInvoker";
  }
  return source === join(sdk, "transport.ts") && decl.name?.text === "invoke";
}

// Wave3 的默认 invokeImpl 透传参数，独立计其上游字面量，不能靠撞名 invoke 判定。
// 只有首参确实传给 SDK 首参才记录别名，无关同名方法或常量替换不会被计入。
function forwardingInvoker(call, checker) {
  const owner = ts.findAncestor(call, ts.isFunctionLike);
  let arg = call.arguments[0];
  if (!owner || !arg || !owner.parameters.length) return;
  while (ts.isAsExpression(arg) || ts.isParenthesizedExpression(arg)) arg = arg.expression;
  if (checker.getSymbolAtLocation(arg)?.valueDeclaration === owner.parameters[0]) return owner;
}

export function auditNextIpc(sources) {
  const program = createProgram(sources);
  const checker = program.getTypeChecker();
  const registered = new Set(parseGenerateHandler(join(app, "src-tauri/src/lib.rs")).map((v) => v.commandName));
  const domains = new Map();
  const methods = new Map();
  const plugins = new Map();
  const links = new Map();
  const business = [];
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile || !file.fileName.startsWith(root + "/")) continue;
    const path = pathOf(file.fileName);
    if (path.startsWith("core/ipc/domains/")) {
      // SDK 只作映射表，不在这里产生任何命中。
      walk(file, (node) => {
        if (!ts.isArrowFunction(node) || !ts.isCallExpression(node.body) ||
            node.body.expression.getText() !== "invoke") return;
        const name = node.body.arguments[0]?.text;
        if (!registered.has(name)) throw new Error(`SDK 与当前 Rust 命令集不一致: ${name}`);
        domains.set(name, node.parent.parent.parent.name.text);
        methods.set(node, name);
      });
    } else if (file.fileName === join(sdk, "transport.ts")) {
      walk(file, (node) => {
        linkAliases(node, checker, links);
        if (!ts.isCallExpression(node)) return;
        const native = nativeMethod(node, checker);
        if (native) add(plugins, ts.findAncestor(node, ts.isFunctionLike), native);
      });
    } else if (!path.startsWith("core/ipc/") && !/\.(generated|test|spec)\./.test(path)) {
      business.push(file);
      walk(file, (node) => linkAliases(node, checker, links));
    }
  }
  if (domains.size !== registered.size) throw new Error("SDK 与当前 Rust 命令集不一致，请核对 verify:ipc");

  const commands = new Map();
  const native = new Map();
  const unresolved = new Set();
  const forwarders = new Set();
  const calls = new Map();
  for (const file of business) {
    walk(file, (node) => {
      if (!ts.isCallExpression(node)) return;
      const targets = origins(node, checker, links);
      calls.set(node, targets);
      if ([...targets].some(isInvoker)) {
        const wrapper = forwardingInvoker(node, checker);
        if (wrapper) forwarders.add(wrapper);
      }
    });
  }
  for (const [node, targets] of calls) {
    const file = node.getSourceFile();
    const { line, character } = file.getLineAndCharacterOfPosition(node.getStart());
    const site = `${pathOf(file.fileName)}:${line + 1}:${character + 1}`;
    const direct = nativeMethod(node, checker);
    if (direct) add(native, direct, site);
    for (const decl of targets) {
      if (methods.has(decl)) add(commands, methods.get(decl), site);
      for (const plugin of plugins.get(decl) ?? []) add(native, plugin, site);
      if (!isInvoker(decl) && !forwarders.has(decl)) continue;
      const arg = node.arguments[0];
      const type = arg && checker.getTypeAtLocation(arg);
      const name = type?.isStringLiteral() ? type.value : undefined;
      const plugin = name?.match(/^plugin:([\w-]+)\|(\w+)$/);
      if (registered.has(name)) add(commands, name, site);
      else if (plugin) add(native, `plugin-${plugin[1]}.${snakeToCamel(plugin[2])}`, site);
      else unresolved.add(site);
    }
  }

  const groups = new Map();
  const pluginGroups = new Map();
  for (const key of native.keys()) {
    if (!key.startsWith("plugin-")) continue;
    const [name, method] = key.split(".");
    add(pluginGroups, name, method);
  }
  for (const name of commands.keys()) add(groups, domains.get(name), name);
  return {
    count: commands.size,
    total: registered.size,
    groups: sorted(groups),
    commands: sorted(commands),
    pluginGroups: sorted(pluginGroups),
    pluginCount: pluginGroups.size,
    pluginMethodCount: [...pluginGroups.values()].reduce((n, methods) => n + methods.size, 0),
    native: sorted(native),
    unresolved: [...unresolved].sort(),
    remaining: [...registered].filter((name) => !commands.has(name)).sort(),
  };
}

function printSummary(label, audit) {
  console.log(`${label}: ${audit.count}/${audit.total} static Rust commands`);
  console.log(Object.entries(audit.groups).map(([name, items]) => name + "=" + items.length).join(" "));
  console.log(`${audit.pluginCount} plugins / ${audit.pluginMethodCount} methods:`,
    Object.entries(audit.pluginGroups).map(([name, items]) => name + "=" + items.length).join(" "));
  console.log("Native calls (including drag event):", Object.keys(audit.native).join(", "));
  console.log("Unresolved invoke sites (excluded):", audit.unresolved.join(", ") || "none");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values: { ref, json } } = parseArgs({
    options: { ref: { type: "string" }, json: { type: "boolean" } },
  });
  const baseline = ref ? auditNextIpc(readRevision(ref)) : undefined;
  const current = auditNextIpc();
  const diff = {};
  if (baseline) {
    for (const key of ["commands", "native"]) {
      diff[key] = {
        added: Object.keys(current[key]).filter((item) => !baseline[key][item]),
        removed: Object.keys(baseline[key]).filter((item) => !current[key][item]),
      };
    }
  }
  if (json) {
    console.log(JSON.stringify({ ref, baseline, current, diff }, null, 2));
  } else {
    if (baseline) printSummary(ref, baseline);
    printSummary("src-next", current);
    if (baseline) console.log(JSON.stringify(diff, null, 2));
  }
}
