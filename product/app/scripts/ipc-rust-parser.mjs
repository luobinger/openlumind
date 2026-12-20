/**
 * Deterministic Rust Tauri IPC parser.
 * Extracts all `generate_handler![]` commands from `src-tauri/src/lib.rs`,
 * resolves module files (including `#[path = "..."]`), parses `#[tauri::command]`
 * signatures, Tauri 2 `rename_all` rules, and referenced Rust structs/enums.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const TAURI_INJECTED_BASE_TYPES = new Set([
  "State",
  "AppHandle",
  "Window",
  "WebviewWindow",
  "Webview",
  "Request",
]);

/**
 * Convert `snake_case` to `camelCase` following Tauri 2 / serde `camelCase` rules.
 */
export function snakeToCamel(name) {
  if (!name.includes("_")) return name;
  return name.replace(/_+([a-zA-Z0-9])/g, (_, ch) => ch.toUpperCase());
}

/**
 * Apply serde / Tauri `rename_all` transform to a Rust identifier.
 */
export function applyRenameAll(name, renameAll) {
  switch (renameAll) {
    case "snake_case":
      return name;
    case "lowercase":
      return name.toLowerCase();
    case "UPPERCASE":
      return name.toUpperCase();
    case "PascalCase": {
      const camel = snakeToCamel(name);
      return camel.charAt(0).toUpperCase() + camel.slice(1);
    }
    case "kebab-case":
      return name.replace(/_/g, "-");
    case "SCREAMING_SNAKE_CASE":
      return name.toUpperCase();
    case "camelCase":
    default:
      return snakeToCamel(name);
  }
}

/**
 * If `text[i]` starts a Rust string/raw-string/char literal, return the index just after it;
 * otherwise return -1.
 */
function skipRustLiteral(text, i) {
  const n = text.length;
  const ch = text[i];

  // Raw string literal: r"...", r#"..."#, br#"..."#, etc.
  const prevIsIdent = i > 0 && /[a-zA-Z0-9_]/.test(text[i - 1]);
  if (!prevIsIdent && (ch === "r" || (ch === "b" && text[i + 1] === "r"))) {
    let j = ch === "b" ? i + 2 : i + 1;
    let hashes = 0;
    while (j < n && text[j] === "#") {
      hashes++;
      j++;
    }
    if (j < n && text[j] === '"') {
      j++;
      while (j < n) {
        if (text[j] === '"') {
          let k = j + 1;
          let matched = 0;
          while (k < n && matched < hashes && text[k] === "#") {
            matched++;
            k++;
          }
          if (matched === hashes) return k;
        }
        j++;
      }
      return n;
    }
  }

  // Normal or byte string literal: "..." or b"..."
  if (ch === '"' || (ch === "b" && text[i + 1] === '"')) {
    let j = ch === "b" ? i + 2 : i + 1;
    while (j < n) {
      if (text[j] === "\\") j += 2;
      else if (text[j] === '"') return j + 1;
      else j++;
    }
    return n;
  }

  // Char literal: 'a', '\'', '\x7f', '\u{1234}' (but NOT lifetime 'a or 'static)
  if (ch === "'" && i + 1 < n) {
    if (text[i + 1] === "\\") {
      let j = i + 2;
      while (j < n && text[j] !== "'") j++;
      return j < n ? j + 1 : n;
    }
    if (i + 2 < n && text[i + 2] === "'") {
      return i + 3;
    }
  }

  return -1;
}

/**
 * Strip `//` line comments and `/* ... *\/` block comments from Rust code,
 * preserving string/raw-string/char literals.
 */
export function stripRustComments(source) {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const litEnd = skipRustLiteral(source, i);
    if (litEnd > i) {
      out += source.slice(i, litEnd);
      i = litEnd;
      continue;
    }
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      let depth = 1;
      while (i < n && depth > 0) {
        if (source[i] === "/" && source[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (source[i] === "*" && source[i + 1] === "/") {
          depth--;
          i += 2;
        } else {
          i++;
        }
      }
      out += " ";
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Find the matching closing delimiter for `openChar` starting at `openIndex`.
 */
function findMatchingDelimiter(text, openIndex, openChar, closeChar) {
  let depth = 0;
  let i = openIndex;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '"') {
      i++;
      while (i < n) {
        if (text[i] === "\\") i += 2;
        else if (text[i] === '"') {
          i++;
          break;
        } else i++;
      }
      continue;
    }
    if (ch === openChar) depth++;
    else if (ch === closeChar) {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

/**
 * Split a comma-separated list at depth 0 across `()`, `<>`, `[]`, `{}`.
 */
export function splitTopLevelComma(text) {
  const parts = [];
  let depthParen = 0;
  let depthAngle = 0;
  let depthBracket = 0;
  let depthBrace = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '"') {
      i++;
      while (i < text.length) {
        if (text[i] === "\\") i += 2;
        else if (text[i] === '"') break;
        else i++;
      }
      continue;
    }
    if (ch === "-" && next === ">") {
      i++;
      continue;
    }
    if (ch === "(") depthParen++;
    else if (ch === ")") depthParen--;
    else if (ch === "<") depthAngle++;
    else if (ch === ">") depthAngle = Math.max(0, depthAngle - 1);
    else if (ch === "[") depthBracket++;
    else if (ch === "]") depthBracket--;
    else if (ch === "{") depthBrace++;
    else if (ch === "}") depthBrace--;
    else if (
      ch === "," &&
      depthParen === 0 &&
      depthAngle === 0 &&
      depthBracket === 0 &&
      depthBrace === 0
    ) {
      const piece = text.slice(start, i).trim();
      if (piece) parts.push(piece);
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

/**
 * Parse `tauri::generate_handler![...]` from `lib.rs`.
 */
export function parseGenerateHandler(libRsPath) {
  const raw = readFileSync(libRsPath, "utf8");
  const marker = "tauri::generate_handler![";
  const markerIdx = raw.indexOf(marker);
  if (markerIdx < 0) {
    throw new Error(`Could not find ${marker} in ${libRsPath}`);
  }
  const openBracketIdx = markerIdx + marker.length - 1;
  const closeBracketIdx = findMatchingDelimiter(raw, openBracketIdx, "[", "]");
  if (closeBracketIdx < 0) {
    throw new Error(`Unclosed tauri::generate_handler![] in ${libRsPath}`);
  }
  const block = raw.slice(openBracketIdx + 1, closeBracketIdx);
  const cleaned = stripRustComments(block);

  const commands = [];
  const seen = new Set();
  const lines = cleaned.split("\n");
  let pendingCfg = null;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const cfgMatch = line.match(/^#\[cfg\((.+)\)\]$/);
    if (cfgMatch) {
      pendingCfg = cfgMatch[1].trim();
      continue;
    }
    for (const item of splitTopLevelComma(line)) {
      const entry = item.replace(/,$/, "").trim();
      if (!entry) continue;
      if (seen.has(entry)) {
        throw new Error(`Duplicate command in generate_handler![]: ${entry}`);
      }
      seen.add(entry);
      const lastSep = entry.lastIndexOf("::");
      const modulePath = lastSep >= 0 ? entry.slice(0, lastSep) : "root";
      const commandName = lastSep >= 0 ? entry.slice(lastSep + 2) : entry;
      const topModule = modulePath === "root" ? "root" : modulePath.split("::")[0];
      if (pendingCfg && /feature\s*=\s*"legacy-compat"/.test(pendingCfg)) {
        pendingCfg = null;
        continue;
      }
      commands.push({
        fullPath: entry,
        modulePath,
        topModule,
        commandName,
        cfg: pendingCfg,
      });
      pendingCfg = null;
    }
  }
  return commands;
}

/**
 * Resolve a Rust module path (e.g. `browser::ext`, `agent_runtime::artifacts`, `root`)
 * to its `.rs` file path, following `#[path = "..."]` declarations.
 */
export function resolveRustModuleFile(srcDir, modulePath) {
  const libFile = join(srcDir, "lib.rs");
  if (!modulePath || modulePath === "root") {
    return libFile;
  }
  const parts = modulePath.split("::");
  let curDir = srcDir;
  let curFile = libFile;

  for (const part of parts) {
    const parentText = readFileSync(curFile, "utf8");
    const pathAttrRe = new RegExp(
      `#\\[path\\s*=\\s*"([^"]+)"\\]\\s*(?:pub(?:\\([^)]*\\))?\\s+)?mod\\s+${part}\\s*;`
    );
    const pm = parentText.match(pathAttrRe);
    if (pm) {
      curFile = join(dirname(curFile), pm[1]);
      curDir = dirname(curFile);
      continue;
    }
    const directFile = join(curDir, `${part}.rs`);
    const modFile = join(curDir, part, "mod.rs");
    if (existsSync(directFile)) {
      curFile = directFile;
      curDir = join(curDir, part);
    } else if (existsSync(modFile)) {
      curFile = modFile;
      curDir = join(curDir, part);
    } else {
      return null;
    }
  }
  return curFile;
}

/**
 * Check if a Rust parameter type is injected by the Tauri host rather than passed from frontend.
 */
export function isTauriInjectedParam(rustType) {
  const stripped = rustType
    .replace(/^&(?:'[a-zA-Z_]+\s+)?(?:mut\s+)?/, "")
    .trim();
  const base = stripped.split("<")[0].trim();
  const leaf = base.includes("::") ? base.split("::").pop() : base;
  return TAURI_INJECTED_BASE_TYPES.has(leaf);
}

/**
 * Extract `#[tauri::command(...)]` / `#[command(...)]` attribute metadata
 * immediately preceding a function definition.
 */
function extractCommandAttribute(cleanedSource, fnStartIdx) {
  // Look backwards up to the previous `;`, `}`, or start of file.
  let scanStart = fnStartIdx - 1;
  while (scanStart >= 0) {
    const ch = cleanedSource[scanStart];
    if (ch === ";" || ch === "}") {
      scanStart++;
      break;
    }
    scanStart--;
  }
  if (scanStart < 0) scanStart = 0;

  const prefix = cleanedSource.slice(scanStart, fnStartIdx);
  const cmdAttrRe = /#\[(?:tauri::)?command(?:\(([^)]*)\))?\]/g;
  let lastMatch = null;
  let m;
  while ((m = cmdAttrRe.exec(prefix)) !== null) {
    lastMatch = m;
  }
  if (!lastMatch) return null;

  const attrArgs = lastMatch[1] || "";
  const renameMatch = attrArgs.match(/rename_all\s*=\s*"([^"]+)"/);
  const renameAll = renameMatch ? renameMatch[1] : "camelCase";
  return {
    renameAll,
    rawAttr: lastMatch[0],
  };
}

/**
 * Parse the `#[tauri::command]` function signature for `commandName` in a Rust source file.
 */
export function parseRustCommandSignature(rawSource, commandName, cleanedSource = null) {
  const cleaned = cleanedSource ?? stripRustComments(rawSource);
  const fnRe = new RegExp(
    `(?:pub(?:\\([^)]*\\))?\\s+)?(?:async\\s+)?fn\\s+${commandName}\\b`,
    "g"
  );

  let match;
  while ((match = fnRe.exec(cleaned)) !== null) {
    const attr = extractCommandAttribute(cleaned, match.index);
    if (!attr) continue;

    let cursor = match.index + match[0].length;
    while (cursor < cleaned.length && /\s/.test(cleaned[cursor])) cursor++;

    // Skip optional generic parameter list `<...>`
    if (cleaned[cursor] === "<") {
      const closeAngle = findMatchingDelimiter(cleaned, cursor, "<", ">");
      if (closeAngle < 0) {
        throw new Error(`Unclosed generic list on fn ${commandName}`);
      }
      cursor = closeAngle + 1;
      while (cursor < cleaned.length && /\s/.test(cleaned[cursor])) cursor++;
    }

    if (cleaned[cursor] !== "(") continue;
    const closeParen = findMatchingDelimiter(cleaned, cursor, "(", ")");
    if (closeParen < 0) {
      throw new Error(`Unclosed parameter list on fn ${commandName}`);
    }

    const paramsRaw = cleaned.slice(cursor + 1, closeParen);
    const afterParen = cleaned.slice(closeParen + 1);
    const braceIdx = afterParen.indexOf("{");
    if (braceIdx < 0) {
      throw new Error(`Missing function body brace on fn ${commandName}`);
    }

    let sigTail = afterParen.slice(0, braceIdx).trim();
    const whereIdx = sigTail.search(/\bwhere\b/);
    if (whereIdx >= 0) {
      sigTail = sigTail.slice(0, whereIdx).trim();
    }

    let returnRustType = "()";
    if (sigTail.startsWith("->")) {
      returnRustType = sigTail.slice(2).trim();
    }

    const params = [];
    for (const rawParam of splitTopLevelComma(paramsRaw)) {
      const withoutAttrs = rawParam.replace(/#\[[^\]]*\]\s*/g, "").trim();
      const colonIdx = withoutAttrs.indexOf(":");
      if (colonIdx < 0) continue;
      const rustName = withoutAttrs.slice(0, colonIdx).replace(/^mut\s+/, "").trim();
      const rustType = withoutAttrs.slice(colonIdx + 1).trim();
      if (isTauriInjectedParam(rustType)) continue;

      const isOptional = /^Option\s*</.test(rustType) || /^std::option::Option\s*</.test(rustType);
      const frontendName = applyRenameAll(rustName, attr.renameAll);
      params.push({
        rustName,
        frontendName,
        rustType,
        optional: isOptional,
      });
    }

    return {
      commandName,
      renameAll: attr.renameAll,
      params,
      returnRustType,
    };
  }

  throw new Error(`Could not find #[tauri::command] fn ${commandName}`);
}

/**
 * Unwrap outer `Result<T, E>` or `Option<T>` generic argument.
 */
function unwrapGeneric(typeStr, wrapperNames) {
  for (const name of wrapperNames) {
    const re = new RegExp(`^(?:[a-zA-Z0-9_]+::)*${name}\\s*<([\\s\\S]+)>$`);
    const m = typeStr.match(re);
    if (m) {
      return splitTopLevelComma(m[1]);
    }
  }
  return null;
}

/**
 * Map a Rust type expression to a TypeScript type string.
 */
export function mapRustTypeToTs(rawRustType, knownTypes = new Set()) {
  const t = rawRustType.replace(/\s+/g, " ").trim();
  if (!t || t === "()") return "void";

  // Unwrap Result<T, E>
  const resArgs = unwrapGeneric(t, ["Result"]);
  if (resArgs) {
    return mapRustTypeToTs(resArgs[0] || "()", knownTypes);
  }

  // Unwrap Option<T>
  const optArgs = unwrapGeneric(t, ["Option"]);
  if (optArgs) {
    return `${mapRustTypeToTs(optArgs[0], knownTypes)} | null`;
  }

  // Channel<T>
  const chanArgs = unwrapGeneric(t, ["Channel"]);
  if (chanArgs) {
    return `IpcChannel<${mapRustTypeToTs(chanArgs[0], knownTypes)}>`;
  }

  // Vec<T> / &[T]
  const vecArgs = unwrapGeneric(t, ["Vec", "VecDeque"]);
  if (vecArgs) {
    const inner = mapRustTypeToTs(vecArgs[0], knownTypes);
    return inner.includes("|") ? `(${inner})[]` : `${inner}[]`;
  }

  // HashMap<K, V> / BTreeMap<K, V>
  const mapArgs = unwrapGeneric(t, ["HashMap", "BTreeMap"]);
  if (mapArgs && mapArgs.length >= 2) {
    const valTs = mapRustTypeToTs(mapArgs[1], knownTypes);
    return `Record<string, ${valTs}>`;
  }

  // Tuple `(A, B)`
  if (t.startsWith("(") && t.endsWith(")")) {
    const inner = t.slice(1, -1).trim();
    if (!inner) return "void";
    const items = splitTopLevelComma(inner).map((x) => mapRustTypeToTs(x, knownTypes));
    return `[${items.join(", ")}]`;
  }

  // Primitives and standard types
  const normalized = t.replace(/^&(?:'[a-zA-Z_]+\s+)?(?:mut\s+)?/, "").trim();
  if (
    normalized === "String" ||
    normalized === "str" ||
    normalized === "PathBuf" ||
    normalized === "std::path::PathBuf"
  ) {
    return "string";
  }
  if (normalized === "bool") return "boolean";
  if (
    /^(?:i8|i16|i32|i64|i128|isize|u8|u16|u32|u64|u128|usize|f32|f64)$/.test(
      normalized
    )
  ) {
    return "number";
  }
  if (
    normalized === "Value" ||
    normalized === "serde_json::Value"
  ) {
    return "JsonValue";
  }
  if (normalized === "serde_json::Map<String, Value>" || normalized === "Map<String, Value>") {
    return "JsonObject";
  }

  // Named struct or enum
  const leaf = normalized.split("<")[0].split("::").pop().trim();
  if (knownTypes.has(leaf)) {
    return leaf;
  }

  return "JsonValue";
}

/**
 * Extract `serde` struct and enum definitions from all `.rs` files in `srcDir`.
 */
export function extractRustStructsAndEnums(srcDir) {
  const rsFiles = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".rs")) rsFiles.push(full);
    }
  }
  walk(srcDir);
  rsFiles.sort();

  const definitions = new Map();

  for (const file of rsFiles) {
    const raw = readFileSync(file, "utf8");
    if (!raw.includes("Serialize") && !raw.includes("Deserialize")) continue;
    const cleaned = stripRustComments(raw);

    // Match structs with `{ ... }`
    const structRe = /(?:^|\n)\s*(?:#\[[^\]]+\]\s*)*(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Z][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\s*\{/g;
    let m;
    while ((m = structRe.exec(cleaned)) !== null) {
      const name = m[1];
      const attrBlock = m[0];
      if (!/Serialize|Deserialize/.test(attrBlock)) continue;
      const openBrace = m.index + m[0].length - 1;
      const closeBrace = findMatchingDelimiter(cleaned, openBrace, "{", "}");
      if (closeBrace < 0) continue;

      const renameAllMatch = attrBlock.match(/rename_all\s*=\s*"([^"]+)"/);
      const structRenameAll = renameAllMatch ? renameAllMatch[1] : "snake_case";
      const body = cleaned.slice(openBrace + 1, closeBrace);

      const fields = [];
      for (const rawField of splitTopLevelComma(body)) {
        const lines = rawField.trim();
        if (!lines || /#\[serde\([^)]*\bskip\b/.test(lines)) continue;
        const fieldRenameMatch = lines.match(/#\[serde\([^)]*rename\s*=\s*"([^"]+)"/);
        const withoutAttrs = lines.replace(/(?:#\[[^\]]*\]\s*)+/g, "").trim();
        const fieldMatch = withoutAttrs.match(
          /^(?:pub(?:\([^)]*\))?\s+)?([a-zA-Z_][a-zA-Z0-9_]*)\s*:\s*([\s\S]+)$/
        );
        if (!fieldMatch) continue;
        const rustField = fieldMatch[1];
        const rustType = fieldMatch[2].trim();
        const jsonName = fieldRenameMatch
          ? fieldRenameMatch[1]
          : applyRenameAll(rustField, structRenameAll);
        const optional = /^Option\s*</.test(rustType);
        fields.push({ jsonName, rustType, optional });
      }
      if (!definitions.has(name)) {
        definitions.set(name, { kind: "struct", name, fields });
      }
    }

    // Match enums with `{ ... }`
    const enumRe = /(?:^|\n)\s*(?:#\[[^\]]+\]\s*)*(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Z][A-Za-z0-9_]*)\s*(?:<[^>]*>)?\s*\{/g;
    while ((m = enumRe.exec(cleaned)) !== null) {
      const name = m[1];
      const attrBlock = m[0];
      if (!/Serialize|Deserialize/.test(attrBlock)) continue;
      const openBrace = m.index + m[0].length - 1;
      const closeBrace = findMatchingDelimiter(cleaned, openBrace, "{", "}");
      if (closeBrace < 0) continue;

      const renameAllMatch = attrBlock.match(/rename_all\s*=\s*"([^"]+)"/);
      const enumRenameAll = renameAllMatch ? renameAllMatch[1] : "PascalCase";
      const tagMatch = attrBlock.match(/tag\s*=\s*"([^"]+)"/);
      const tagField = tagMatch ? tagMatch[1] : null;
      const body = cleaned.slice(openBrace + 1, closeBrace);

      const variants = [];
      let allUnit = true;
      for (const rawVar of splitTopLevelComma(body)) {
        const v = rawVar.trim();
        if (!v) continue;
        const vm = v.match(/([A-Z][A-Za-z0-9_]*)\s*([({][\s\S]*)?$/);
        if (!vm) continue;
        const varName = vm[1];
        const payload = vm[2] ? vm[2].trim() : null;
        if (payload) allUnit = false;
        const varRename = v.match(/#\[serde\([^)]*rename\s*=\s*"([^"]+)"/);
        const jsonTag = varRename
          ? varRename[1]
          : applyRenameAll(varName, enumRenameAll);
        variants.push({ varName, jsonTag, payload });
      }

      if (!definitions.has(name) && variants.length > 0) {
        definitions.set(name, {
          kind: "enum",
          name,
          tagField,
          allUnit,
          variants,
        });
      }
    }
  }

  return definitions;
}

/**
 * Parse all 556 IPC contracts from `product/app/src-tauri/src`.
 */
export function parseAllIpcContracts(srcDir, options = {}) {
  const { includeTypes = true } = options;
  const libRsPath = join(srcDir, "lib.rs");
  const registered = parseGenerateHandler(libRsPath);
  const fileCache = new Map();

  const commands = [];
  const topModules = new Set();
  const specialRenameCommands = [];

  for (const entry of registered) {
    topModules.add(entry.topModule);
    const rsFile = resolveRustModuleFile(srcDir, entry.modulePath);
    if (!rsFile) {
      throw new Error(
        `Cannot resolve Rust file for ${entry.fullPath} (module ${entry.modulePath})`
      );
    }
    if (!fileCache.has(rsFile)) {
      const raw = readFileSync(rsFile, "utf8");
      fileCache.set(rsFile, { raw, cleaned: stripRustComments(raw) });
    }
    const cached = fileCache.get(rsFile);
    const sig = parseRustCommandSignature(cached.raw, entry.commandName, cached.cleaned);
    if (sig.renameAll !== "camelCase") {
      specialRenameCommands.push(entry.commandName);
    }
    commands.push({
      ...entry,
      rsFile,
      renameAll: sig.renameAll,
      params: sig.params,
      returnRustType: sig.returnRustType,
    });
  }

  const emittedTypes = new Map();
  if (!includeTypes) {
    return {
      commands,
      emittedTypes,
      stats: {
        totalCommands: commands.length,
        topModuleCount: topModules.size,
        topModules: [...topModules].sort(),
        specialRenameCommands,
      },
    };
  }

  const allDefs = extractRustStructsAndEnums(srcDir);

  // Collect transitive closure of custom types referenced in command signatures.
  const referencedTypes = new Set();
  function collectTypeNames(rustType) {
    const tokens = rustType.match(/\b[A-Z][A-Za-z0-9_]*\b/g) || [];
    for (const tok of tokens) {
      if (
        tok === "Option" ||
        tok === "Result" ||
        tok === "Vec" ||
        tok === "VecDeque" ||
        tok === "HashMap" ||
        tok === "BTreeMap" ||
        tok === "String" ||
        tok === "PathBuf" ||
        tok === "Value" ||
        tok === "Channel" ||
        tok === "Map"
      ) {
        continue;
      }
      if (allDefs.has(tok) && !referencedTypes.has(tok)) {
        referencedTypes.add(tok);
        const def = allDefs.get(tok);
        if (def.kind === "struct") {
          for (const f of def.fields) collectTypeNames(f.rustType);
        } else if (def.kind === "enum") {
          for (const v of def.variants) {
            if (v.payload) collectTypeNames(v.payload);
          }
        }
      }
    }
  }

  for (const cmd of commands) {
    for (const p of cmd.params) collectTypeNames(p.rustType);
    collectTypeNames(cmd.returnRustType);
  }

  // Only emit unit enums and structs cleanly representable in TS.
  for (const name of [...referencedTypes].sort()) {
    const def = allDefs.get(name);
    if (!def) continue;
    if (def.kind === "struct" && def.fields.length > 0) {
      emittedTypes.set(name, def);
    } else if (def.kind === "enum" && def.allUnit) {
      emittedTypes.set(name, def);
    }
  }

  return {
    commands,
    emittedTypes,
    stats: {
      totalCommands: commands.length,
      topModuleCount: topModules.size,
      topModules: [...topModules].sort(),
      specialRenameCommands,
    },
  };
}
