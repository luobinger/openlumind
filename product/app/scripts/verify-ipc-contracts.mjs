#!/usr/bin/env node
/**
 * Strict bidirectional verifier for Rust Tauri IPC contracts vs `src-next/core/ipc/`.
 * Checks:
 *   1. 100% command set & 77-module coverage match against `src-tauri/src/lib.rs` (0 missing, 0 ghost).
 *   2. Parameter names (`camelCase` vs `snake_case`) and required/optional flags in both
 *      `IpcCommandArgsMap` and `IPC_COMMAND_SPECS` match Rust `#[tauri::command]` 100%.
 *   3. Every registered command has a callable SDK method in `src-next/core/ipc/domains/*.ts`.
 *   4. Zero circular imports inside `src-next/core/ipc/` and `@tauri-apps/api/core` isolated to `transport.ts`.
 *   5. Zero drift against `gen-ipc-contracts.mjs --check`.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, normalize, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildGeneratedIpcFiles } from "./gen-ipc-contracts.mjs";
import { parseAllIpcContracts } from "./ipc-rust-parser.mjs";

const APP_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC_TAURI_DIR = join(APP_ROOT, "src-tauri", "src");
const IPC_DIR = join(APP_ROOT, "src-next", "core", "ipc");
const DOMAINS_DIR = join(IPC_DIR, "domains");

function parseManifestArgsMap(manifestText) {
  const startMarker = "export interface IpcCommandArgsMap {";
  const startIdx = manifestText.indexOf(startMarker);
  if (startIdx < 0) {
    throw new Error("Missing `export interface IpcCommandArgsMap` in manifest.generated.ts");
  }
  const endIdx = manifestText.indexOf("\n}", startIdx);
  if (endIdx < 0) {
    throw new Error("Unclosed `IpcCommandArgsMap` in manifest.generated.ts");
  }
  const body = manifestText.slice(startIdx + startMarker.length, endIdx);
  const map = new Map();

  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = line.match(/^([a-zA-Z0-9_]+)\s*:\s*([\s\S]+);$/);
    if (!m) continue;
    const cmdName = m[1];
    const typeExpr = m[2].trim();
    if (typeExpr === "Record<string, never>") {
      map.set(cmdName, []);
      continue;
    }
    const innerMatch = typeExpr.match(/^\{([\s\S]*)\}$/);
    if (!innerMatch) {
      throw new Error(`Unexpected arg type for ${cmdName}: ${typeExpr}`);
    }
    const fields = [];
    for (const part of innerMatch[1].split(";")) {
      const f = part.trim();
      if (!f) continue;
      const fm = f.match(/^([a-zA-Z0-9_]+)(\?)?\s*:/);
      if (!fm) {
        throw new Error(`Cannot parse field '${f}' in IpcCommandArgsMap.${cmdName}`);
      }
      fields.push({ name: fm[1], optional: Boolean(fm[2]) });
    }
    map.set(cmdName, fields);
  }
  return map;
}

function parseManifestSpecs(manifestText) {
  const startMarker = "export const IPC_COMMAND_SPECS: Record<IpcCommandName, IpcCommandSpec> = {";
  const startIdx = manifestText.indexOf(startMarker);
  if (startIdx < 0) {
    throw new Error("Missing `IPC_COMMAND_SPECS` in manifest.generated.ts");
  }
  const endIdx = manifestText.indexOf("\n};", startIdx);
  if (endIdx < 0) {
    throw new Error("Unclosed `IPC_COMMAND_SPECS` in manifest.generated.ts");
  }
  const body = manifestText.slice(startIdx + startMarker.length, endIdx);
  const specs = new Map();
  const lineRe =
    /^([a-zA-Z0-9_]+)\s*:\s*\{\s*command:\s*"([^"]+)",\s*module:\s*"([^"]+)",\s*modulePath:\s*"([^"]+)",\s*renameAll:\s*"([^"]+)",\s*params:\s*\[([^\]]*)\],\s*requiredParams:\s*\[([^\]]*)\]\s*\},?$/;

  for (const rawLine of body.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = line.match(lineRe);
    if (!m) {
      throw new Error(`Malformed IPC_COMMAND_SPECS entry: ${line}`);
    }
    const parseStrArr = (s) =>
      s.trim() ? s.split(",").map((x) => JSON.parse(x.trim())) : [];
    specs.set(m[1], {
      command: m[2],
      module: m[3],
      modulePath: m[4],
      renameAll: m[5],
      params: parseStrArr(m[6]),
      requiredParams: parseStrArr(m[7]),
    });
  }
  return specs;
}

function collectDomainInvokedCommands(domainsDir) {
  const invoked = new Set();
  for (const entry of readdirSync(domainsDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".ts") || entry.name === "index.ts") {
      continue;
    }
    const text = readFileSync(join(domainsDir, entry.name), "utf8");
    const re = /invoke\("([a-zA-Z0-9_]+)"/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      invoked.add(m[1]);
    }
  }
  return invoked;
}

function checkNoCircularImportsAndIsolation(ipcDir) {
  const tsFiles = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".ts")) tsFiles.push(full);
    }
  }
  walk(ipcDir);

  const graph = new Map();
  const errors = [];

  for (const file of tsFiles) {
    const rel = relative(ipcDir, file);
    const text = readFileSync(file, "utf8");
    const deps = [];

    const importRe = /from\s+"([^"]+)"/g;
    let m;
    while ((m = importRe.exec(text)) !== null) {
      const spec = m[1];
      if (spec === "@tauri-apps/api/core" && rel !== "transport.ts") {
        errors.push(
          `Isolation violation: ${rel} imports '@tauri-apps/api/core' (only transport.ts may import it)`
        );
      }
      if (spec.startsWith(".")) {
        const resolvedBase = normalize(join(dirname(file), spec));
        const candidates = [`${resolvedBase}.ts`, join(resolvedBase, "index.ts")];
        const target = candidates.find((c) => existsSync(c));
        if (target && target.startsWith(ipcDir)) {
          deps.push(relative(ipcDir, target));
        }
      }
    }
    graph.set(rel, deps);
  }

  const visiting = new Set();
  const visited = new Set();
  function dfs(node, stack) {
    if (visiting.has(node)) {
      const cycleStart = stack.indexOf(node);
      errors.push(
        `Circular import detected: ${[...stack.slice(cycleStart), node].join(" -> ")}`
      );
      return;
    }
    if (visited.has(node)) return;
    visiting.add(node);
    for (const dep of graph.get(node) || []) {
      dfs(dep, [...stack, node]);
    }
    visiting.delete(node);
    visited.add(node);
  }

  for (const node of graph.keys()) {
    dfs(node, []);
  }
  return errors;
}

export function verifyIpcContracts(ipcDir = IPC_DIR, srcTauriDir = SRC_TAURI_DIR) {
  const errors = [];
  const { commands, stats } = parseAllIpcContracts(srcTauriDir);
  const manifestPath = join(ipcDir, "manifest.generated.ts");
  if (!existsSync(manifestPath)) {
    return {
      ok: false,
      errors: [`Missing manifest file: ${manifestPath}`],
      stats,
    };
  }

  const manifestText = readFileSync(manifestPath, "utf8");
  const argsMap = parseManifestArgsMap(manifestText);
  const specsMap = parseManifestSpecs(manifestText);

  const rustCmdNames = new Set(commands.map((c) => c.commandName));
  const manifestCmdNames = new Set(argsMap.keys());
  const specCmdNames = new Set(specsMap.keys());

  // 1. Command set parity
  for (const name of rustCmdNames) {
    if (!manifestCmdNames.has(name)) {
      errors.push(`Missing command in IpcCommandArgsMap: ${name}`);
    }
    if (!specCmdNames.has(name)) {
      errors.push(`Missing command in IPC_COMMAND_SPECS: ${name}`);
    }
  }
  for (const name of manifestCmdNames) {
    if (!rustCmdNames.has(name)) {
      errors.push(`Ghost command in IpcCommandArgsMap (not in lib.rs): ${name}`);
    }
  }
  for (const name of specCmdNames) {
    if (!rustCmdNames.has(name)) {
      errors.push(`Ghost command in IPC_COMMAND_SPECS (not in lib.rs): ${name}`);
    }
  }

  // 2. Parameter names & optionality parity
  for (const cmd of commands) {
    const argsFields = argsMap.get(cmd.commandName);
    if (argsFields) {
      const expected = cmd.params.map((p) => `${p.frontendName}:${p.optional ? "?" : "!"}`);
      const actual = argsFields.map((f) => `${f.name}:${f.optional ? "?" : "!"}`);
      if (JSON.stringify(expected) !== JSON.stringify(actual)) {
        errors.push(
          `Args signature mismatch for '${cmd.commandName}': expected [${expected.join(", ")}], got [${actual.join(", ")}]`
        );
      }
    }

    const spec = specsMap.get(cmd.commandName);
    if (spec) {
      const expectedParams = cmd.params.map((p) => p.frontendName);
      const expectedReq = cmd.params.filter((p) => !p.optional).map((p) => p.frontendName);
      if (JSON.stringify(expectedParams) !== JSON.stringify(spec.params)) {
        errors.push(
          `Spec params mismatch for '${cmd.commandName}': expected [${expectedParams.join(", ")}], got [${spec.params.join(", ")}]`
        );
      }
      if (JSON.stringify(expectedReq) !== JSON.stringify(spec.requiredParams)) {
        errors.push(
          `Spec requiredParams mismatch for '${cmd.commandName}': expected [${expectedReq.join(", ")}], got [${spec.requiredParams.join(", ")}]`
        );
      }
      if (spec.renameAll !== cmd.renameAll) {
        errors.push(
          `Spec renameAll mismatch for '${cmd.commandName}': expected ${cmd.renameAll}, got ${spec.renameAll}`
        );
      }
    }
  }

  // 3. Domain SDK export coverage
  const domainsDir = join(ipcDir, "domains");
  const domainInvoked = collectDomainInvokedCommands(domainsDir);
  for (const name of rustCmdNames) {
    if (!domainInvoked.has(name)) {
      errors.push(`Command '${name}' has no wrapper method in src-next/core/ipc/domains/*.ts`);
    }
  }

  // 4. Circular import & Tauri isolation check
  errors.push(...checkNoCircularImportsAndIsolation(ipcDir));

  // 5. Drift check against deterministic generator
  if (ipcDir === IPC_DIR && srcTauriDir === SRC_TAURI_DIR) {
    const { files } = buildGeneratedIpcFiles(srcTauriDir);
    for (const [filePath, expected] of files.entries()) {
      if (!existsSync(filePath)) {
        errors.push(`Generated file missing: ${relative(APP_ROOT, filePath)}`);
      } else if (readFileSync(filePath, "utf8") !== expected) {
        errors.push(`Generated file drifted from Rust source: ${relative(APP_ROOT, filePath)}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    stats,
    domainCommandCount: domainInvoked.size,
  };
}

function main() {
  const result = verifyIpcContracts();
  if (!result.ok) {
    console.error(`[verify-ipc-contracts] FAIL (${result.errors.length} error(s)):`);
    for (const err of result.errors.slice(0, 30)) {
      console.error(`  - ${err}`);
    }
    if (result.errors.length > 30) {
      console.error(`  ... and ${result.errors.length - 30} more`);
    }
    process.exit(1);
  }
  console.log(
    `[verify-ipc-contracts] PASS: ${result.stats.totalCommands}/${result.stats.totalCommands} commands verified across ${result.stats.topModuleCount} modules (${result.domainCommandCount} domain wrappers, 0 cycles, 0 drift).`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main();
}
