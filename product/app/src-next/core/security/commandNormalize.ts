/**
 * 命令归一化与危险命令判据纯函数（审核 A2 接手自 A 组的 P1-2 / P1-8）。
 * 事故形状：旧实现对每个 token 做 basename 与逐 token 剥引号，
 * `cat /repo/a/f` 与 `cat /repo/b/f`、`cd /x/a` 与 `cd /y/a` 复用同一审批键；引号内分隔符被拆开。
 * 危险判据又只认连写 `-rf/-fr` 与少量 git 子命令，漏掉分写/长选项删除、批量删除、git 丢弃、
 * 配置覆盖和动态不可确定命令。现在按 shell 词法切分：只有命令位置剥路径，参数路径/工作目录/
 * 引号语义原样进入审批键；危险操作保守进入既有审批或拦截，正常只读命令保持可用。
 */

export interface DangerousCommandMatch {
  readonly dangerous: boolean;
  readonly normalized: string;
  readonly nestedCommands: readonly string[];
  readonly reason?: string;
  readonly matchedPattern?: string;
}

type Q = "n" | "s" | "d";
interface Piece { k: "lit" | "exp" | "sub" | "psub"; t: string; c: string; q: Q; d: boolean; b?: string; }
interface Word { ps: Piece[]; text: string; canonical: string; dynamic: boolean; glob: boolean; brace: boolean; subs: boolean; bodies: string[]; quoted: boolean; }
interface Tok { op?: string; word?: Word; }
interface Parse { toks: Tok[]; }
interface Redir { op: string; target: Word | null; }
interface Cmd { words: Word[]; widx: number[]; redirs: Redir[]; }
interface Finding { pattern: string; reason: string; }
interface Adv { next: number; dyn?: boolean; lookup?: boolean; split?: boolean; }
interface Resolved { ci: number; cw: Word | null; name: string; dynCmd: boolean; dynWrap: boolean; args: Word[]; cidx: number[]; widx: number[]; }

const MAX_DEPTH = 24;
const SHELLS = new Set("bash sh zsh dash ksh fish".split(" "));
const INTERPS = new Set("python python2 python3 pypy pypy3 node nodejs tsx ts-node bun deno perl ruby php osascript lua luajit rscript pwsh powershell".split(" "));
const AWKS = new Set("awk gawk mawk nawk".split(" "));
const DEL = new Set("rm rmdir unlink shred truncate srm".split(" "));
const WRAPPERS = new Set("env sudo command exec nohup nice time timeout builtin".split(" "));
const KEYWORDS = new Set("if then elif else fi do done while until for in case esac select function coproc ! { }".split(" "));
const FIND_VAL = new Set("-name -iname -path -ipath -wholename -iwholename -regex -iregex -type -size -mtime -mmin -atime -amin -ctime -cmin -user -group -perm -newer -printf -fprint -fprintf -fls -maxdepth -mindepth".split(" "));
const DEV_SAFE = new Set(["/dev/null", "/dev/stdout", "/dev/stderr", "/dev/tty", "/dev/zero", "/dev/random", "/dev/urandom"]);
const CFG_NAMES = new Set([
  ".bashrc", ".bash_profile", ".bash_login", ".profile", ".zshrc", ".zprofile", ".zshenv", ".zlogin", ".zlogout",
  ".kshrc", ".cshrc", ".tcshrc", ".inputrc", ".vimrc", ".nvimrc", ".gitconfig", ".npmrc", ".yarnrc", ".yarnrc.yml",
  ".pnpmrc", ".env", ".netrc", ".curlrc", ".wgetrc", ".pgpass", ".my.cnf", ".pypirc", ".gitignore", ".dockerignore",
  ".npmignore", ".editorconfig", "config", "settings.json", "tsconfig.json", "jsconfig.json", "package.json",
  "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "cargo.toml", "pyproject.toml", "composer.json", "go.mod",
  "docker-compose.yml", "docker-compose.yaml", "compose.yml", "compose.yaml", "dockerfile",
]);

const qs = (t: string): string => `'${t.replace(/'/g, "'\\''")}'`;
const plain = (t: string): boolean => t.length > 0 && /^[A-Za-z0-9_@%+=:,./-]+$/.test(t);
const usafe = (t: string): boolean => t.length > 0 && /^[A-Za-z0-9_@%+=:,./~*?!\[\]{}#-]+$/.test(t);
const cstat = (t: string): string => (t === "" ? "''" : plain(t) ? t : qs(t));

function cword(ps: Piece[]): string {
  let out = "", i = 0;
  while (i < ps.length) {
    const p = ps[i]!;
    if (p.q === "d") {
      let j = i, dyn = false;
      while (j < ps.length && ps[j]!.q === "d") { if (ps[j]!.k !== "lit") dyn = true; j++; }
      if (dyn) {
        let buf = '"';
        for (let k = i; k < j; k++) {
          const x = ps[k]!;
          buf += x.k === "lit" ? x.t.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$").replace(/`/g, "\\`") : x.c;
        }
        out += buf + '"';
      } else for (let k = i; k < j; k++) out += cstat(ps[k]!.t);
      i = j; continue;
    }
    out += p.k === "lit" ? (p.q === "s" ? cstat(p.t) : usafe(p.t) ? p.t : qs(p.t)) : p.c;
    i++;
  }
  return out === "" ? "''" : out;
}

function ansiC(raw: string): string {
  const simple: Record<string, string> = { a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v", "\\": "\\", "'": "'", '"': '"', "?": "?" };
  let out = "", i = 0;
  while (i < raw.length) {
    const ch = raw[i]!;
    if (ch !== "\\" || i + 1 >= raw.length) { out += ch; i++; continue; }
    const nx = raw[i + 1]!;
    if (nx in simple) { out += simple[nx]!; i += 2; continue; }
    if (nx === "x" || nx === "u" || nx === "U") {
      const max = nx === "x" ? 2 : nx === "u" ? 4 : 8;
      let j = i + 2, dig = "";
      while (j < raw.length && dig.length < max && /[0-9a-fA-F]/.test(raw[j]!)) { dig += raw[j]!; j++; }
      if (dig) { out += String.fromCodePoint(Math.min(parseInt(dig, 16), 0x10ffff)); i = j; continue; }
    }
    if (/[0-7]/.test(nx)) {
      let j = i + 1, dig = "";
      while (j < raw.length && dig.length < 3 && /[0-7]/.test(raw[j]!)) { dig += raw[j]!; j++; }
      out += String.fromCharCode(parseInt(dig, 8) & 0xff); i = j; continue;
    }
    if (nx === "c" && i + 2 < raw.length) { out += String.fromCharCode(raw.charCodeAt(i + 2) & 0x1f); i += 3; continue; }
    out += nx; i += 2;
  }
  return out;
}

function balanced(src: string, start: number, open: string, close: string): number {
  let d = 0, j = start;
  while (j < src.length) {
    const c = src[j]!;
    if (c === "\\") { j += 2; continue; }
    if (c === "'") { j++; while (j < src.length && src[j] !== "'") j++; j++; continue; }
    if (c === '"') { j++; while (j < src.length && src[j] !== '"') j += src[j] === "\\" ? 2 : 1; j++; continue; }
    if (c === open) d++;
    else if (c === close && --d === 0) return j + 1;
    j++;
  }
  return src.length;
}

function readSub(src: string, start: number): { inner: string; end: number } {
  let d = 1, j = start, st: Q = "n", inner = "";
  while (j < src.length) {
    const c = src[j]!;
    if (st === "s") { inner += c; j++; if (c === "'") st = "n"; continue; }
    if (st === "d") {
      if (c === "\\") { inner += src.slice(j, j + 2); j += 2; continue; }
      if (c === '"') { inner += c; j++; st = "n"; continue; }
      if (c === "$" && src[j + 1] === "(") { const e = readSub(src, j + 2).end; inner += src.slice(j, e); j = e; continue; }
      if (c === "`") { const e = readTick(src, j + 1).end; inner += src.slice(j, e); j = e; continue; }
      inner += c; j++; continue;
    }
    if (c === "\\") { inner += src.slice(j, j + 2); j += 2; continue; }
    if (c === "'") { inner += c; j++; st = "s"; continue; }
    if (c === '"') { inner += c; j++; st = "d"; continue; }
    if (c === "`") { const e = readTick(src, j + 1).end; inner += src.slice(j, e); j = e; continue; }
    if (c === "(") { d++; inner += c; j++; continue; }
    if (c === ")") { if (--d === 0) return { inner, end: j + 1 }; inner += c; j++; continue; }
    inner += c; j++;
  }
  return { inner, end: src.length };
}

function readTick(src: string, start: number): { inner: string; end: number } {
  let j = start, inner = "";
  while (j < src.length) {
    const c = src[j]!;
    if (c === "\\") {
      const nx = src[j + 1];
      if (nx === "`" || nx === "\\" || nx === "$") { inner += nx; j += 2; continue; }
      inner += c + (nx ?? ""); j += nx === undefined ? 1 : 2; continue;
    }
    if (c === "`") return { inner, end: j + 1 };
    inner += c; j++;
  }
  return { inner, end: src.length };
}

function embeddedBodies(text: string): string[] {
  const out: string[] = [];
  let j = 0;
  while (j < text.length) {
    const c = text[j]!;
    if (c === "\\") { j += 2; continue; }
    if (c === "'") { j++; while (j < text.length && text[j] !== "'") j++; j++; continue; }
    if (c === '"') {
      j++;
      while (j < text.length && text[j] !== '"') {
        if (text[j] === "\\") { j += 2; continue; }
        if (text[j] === "$" && text[j + 1] === "(") { const r = readSub(text, j + 2); out.push(r.inner); j = r.end; continue; }
        if (text[j] === "`") { const r = readTick(text, j + 1); out.push(r.inner); j = r.end; continue; }
        j++;
      }
      j++; continue;
    }
    if (c === "$" && text[j + 1] === "(" && text[j + 2] !== "(") { const r = readSub(text, j + 2); out.push(r.inner); j = r.end; continue; }
    if (c === "`") { const r = readTick(text, j + 1); out.push(r.inner); j = r.end; continue; }
    j++;
  }
  return out;
}

function parseShell(src: string, depth: number): Parse {
  const toks: Tok[] = [], n = src.length;
  let i = 0;
  function parseWord(): Word {
    const ps: Piece[] = [], extra: string[] = [];
    let quoted = false;
    const lit = (t: string, q: Q): void => {
      if (!t) return;
      const last = ps[ps.length - 1];
      if (last && last.k === "lit" && last.q === q) last.t += t;
      else ps.push({ k: "lit", t, c: "", q, d: false });
    };
    const addSub = (body: string, raw: string, q: Q, opener: "$" | "<" | ">"): void => {
      const inner = normInternal(body, depth + 1);
      ps.push({ k: opener === "$" ? "sub" : "psub", t: raw, c: `${opener}(${inner})`, q, d: true, b: body });
    };
    const dollar = (q: Q): boolean => {
      if (src[i] !== "$") return false;
      const nx = src[i + 1];
      if (nx === "(") {
        if (src[i + 2] === "(") {
          const end = balanced(src, i + 1, "(", ")"), raw = src.slice(i, end);
          i = end; ps.push({ k: "exp", t: raw, c: raw, q, d: true }); return true;
        }
        const r = readSub(src, i + 2), raw = src.slice(i, r.end);
        i = r.end; addSub(r.inner, raw, q, "$"); return true;
      }
      if (nx === "{") {
        const end = balanced(src, i + 1, "{", "}"), raw = src.slice(i, end);
        const inner = raw.endsWith("}") ? raw.slice(2, -1) : raw.slice(2);
        extra.push(...embeddedBodies(inner));
        i = end; ps.push({ k: "exp", t: raw, c: raw, q, d: true }); return true;
      }
      if (nx !== undefined && /[A-Za-z_]/.test(nx)) {
        let j = i + 2;
        while (j < n && /[A-Za-z0-9_]/.test(src[j]!)) j++;
        const raw = src.slice(i, j);
        i = j; ps.push({ k: "exp", t: raw, c: raw, q, d: true }); return true;
      }
      if (nx !== undefined && /[0-9@*#?$!-]/.test(nx)) {
        const raw = src.slice(i, i + 2);
        i += 2; ps.push({ k: "exp", t: raw, c: raw, q, d: true }); return true;
      }
      return false;
    };
    const doubleQ = (): void => {
      quoted = true;
      while (i < n) {
        const c = src[i]!;
        if (c === '"') { i++; return; }
        if (c === "\\") {
          const nx = src[i + 1];
          if (nx === '"' || nx === "\\" || nx === "$" || nx === "`") { lit(nx, "d"); i += 2; continue; }
          if (nx === "\n") { i += 2; continue; }
          if (nx === "\r" && src[i + 2] === "\n") { i += 3; continue; }
          lit("\\", "d"); i++; continue;
        }
        if (c === "$") { if (dollar("d")) continue; lit("$", "d"); i++; continue; }
        if (c === "`") { const r = readTick(src, i + 1), raw = src.slice(i, r.end); i = r.end; addSub(r.inner, raw, "d", "$"); continue; }
        lit(c, "d"); i++;
      }
    };
    while (i < n) {
      const c = src[i]!;
      if ((c === "<" || c === ">") && src[i + 1] === "(") {
        const r = readSub(src, i + 2), raw = src.slice(i, r.end);
        i = r.end; addSub(r.inner, raw, "n", c === "<" ? "<" : ">"); continue;
      }
      if (c === " " || c === "\t" || c === "\r" || c === "\n" || "|&;()<>".includes(c)) break;
      if (c === "\\") {
        const nx = src[i + 1];
        if (nx === "\n") { i += 2; continue; }
        if (nx === "\r" && src[i + 2] === "\n") { i += 3; continue; }
        if (nx !== undefined) { lit(nx, "n"); i += 2; } else { lit("\\", "n"); i++; }
        continue;
      }
      if (c === "'") {
        quoted = true; i++; let content = "";
        while (i < n && src[i] !== "'") { content += src[i]!; i++; }
        if (i < n) i++;
        lit(content, "s"); continue;
      }
      if (c === "$" && src[i + 1] === "'") {
        quoted = true; i += 2; let raw = "";
        while (i < n) {
          const ch = src[i]!;
          if (ch === "\\" && i + 1 < n) { raw += ch + src[i + 1]!; i += 2; continue; }
          if (ch === "'") { i++; break; }
          raw += ch; i++;
        }
        lit(ansiC(raw), "s"); continue;
      }
      if (c === "$" && src[i + 1] === '"') { quoted = true; i += 2; doubleQ(); continue; }
      if (c === '"') { quoted = true; i++; doubleQ(); continue; }
      if (c === "$") { if (dollar("n")) continue; lit("$", "n"); i++; continue; }
      if (c === "`") { const r = readTick(src, i + 1), raw = src.slice(i, r.end); i = r.end; addSub(r.inner, raw, "n", "$"); continue; }
      lit(c, "n"); i++;
    }
    const text = ps.map((p) => p.t).join("");
    let unq = "";
    for (const p of ps) if (p.k === "lit" && p.q === "n") unq += p.t;
    const bodies: string[] = [];
    for (const p of ps) if (p.b) bodies.push(p.b);
    bodies.push(...extra);
    return {
      ps, text, canonical: cword(ps),
      dynamic: ps.some((p) => p.d),
      glob: /[*?]|\[[^\]]+\]/.test(unq),
      brace: /\{[^{}]*(?:,|\.\.)[^{}]*\}/.test(unq),
      subs: ps.some((p) => p.k === "sub" || p.k === "psub"),
      bodies, quoted,
    };
  }
  while (i < n) {
    const c = src[i]!;
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }
    if (c === "\n") { toks.push({ op: ";" }); i++; continue; }
    if (c === "\\" && src[i + 1] === "\n") { i += 2; continue; }
    if (c === "\\" && src[i + 1] === "\r" && src[i + 2] === "\n") { i += 3; continue; }
    if (c === "#") { while (i < n && src[i] !== "\n") i++; continue; }
    if ((c === "<" || c === ">") && src[i + 1] === "(") { const before = i; toks.push({ word: parseWord() }); if (i === before) i++; continue; }
    const fd = /^(\d+)(>>|>\||>&|>|<<-|<<<|<<|<>|<&|<)/.exec(src.slice(i));
    if (fd) { const op = `${fd[1]!}${fd[2]!}`; toks.push({ op }); i += op.length; continue; }
    const three = src.slice(i, i + 3);
    let op: string | null = null;
    if (three.startsWith("&>>")) op = "&>>";
    else if (three.startsWith("&>")) op = "&>";
    else if (three.startsWith("<<-")) op = "<<-";
    else if (three.startsWith("<<<")) op = "<<<";
    else if (three.startsWith("<<")) op = "<<";
    else if (three.startsWith("<>")) op = "<>";
    else if (three.startsWith("<&")) op = "<&";
    else if (three.startsWith(">>")) op = ">>";
    else if (three.startsWith(">|")) op = ">|";
    else if (three.startsWith(">&")) op = ">&";
    else if (three.startsWith("&&")) op = "&&";
    else if (three.startsWith("||")) op = "||";
    else if (three.startsWith("|&")) op = "|&";
    else if (three.startsWith(";;")) op = ";;";
    else if ("|&;()<>".includes(c)) op = c;
    if (op) { i += op === ";;" ? 2 : op.length; toks.push({ op: op === ";;" ? ";" : op }); continue; }
    const before = i;
    toks.push({ word: parseWord() });
    if (i === before) i++;
  }
  return { toks };
}

const isRedir = (op: string): boolean => op === "&>" || op === "&>>" || /^\d*(?:>>|>\||>&|>|<<-|<<<|<<|<>|<&|<)$/.test(op);
const isOutRedir = (op: string): boolean => op === "&>" || op === "&>>" || /^\d*(?:>>|>\||>&|>)$/.test(op);
const isInRedir = (op: string): boolean => /^\d*(?:<<<|<<-|<<|<>|<&|<)$/.test(op);

function pipelines(toks: Tok[]): Cmd[][] {
  const out: Cmd[][] = [];
  let pipe: Cmd[] = [], cur: Cmd = { words: [], widx: [], redirs: [] }, pending: Redir | null = null;
  const flushCmd = (): void => {
    if (cur.words.length || cur.redirs.length) pipe.push(cur);
    cur = { words: [], widx: [], redirs: [] }; pending = null;
  };
  const flushPipe = (): void => { flushCmd(); if (pipe.length) out.push(pipe); pipe = []; };
  for (let idx = 0; idx < toks.length; idx++) {
    const t = toks[idx]!;
    if (t.word) {
      if (pending) { pending.target = t.word; pending = null; }
      else if (!t.word.quoted && (t.word.text === "{" || t.word.text === "}")) flushPipe();
      else { cur.words.push(t.word); cur.widx.push(idx); }
      continue;
    }
    const op = t.op ?? "";
    if (isRedir(op)) { const r: Redir = { op, target: null }; cur.redirs.push(r); pending = r; continue; }
    pending = null;
    if (op === "|" || op === "|&") flushCmd(); else flushPipe();
  }
  flushPipe();
  return out;
}

function cmdName(text: string): string {
  const v = text.trim();
  if (v.includes("/") && !v.includes("://")) {
    const parts = v.split("/").filter(Boolean);
    return parts[parts.length - 1] ?? v;
  }
  return v;
}
const isAssign = (w: Word): boolean => /^[A-Za-z_][A-Za-z0-9_]*=/.test(w.text);

function advWrapper(name: string, ws: Word[], start: number): Adv {
  let i = start, dyn = false;
  const arg = (): void => { if (ws[i + 1]?.dynamic) dyn = true; i += 2; };
  if (name === "env") {
    let split = false;
    while (i < ws.length) {
      const w = ws[i]!, t = w.text;
      if (t === "--") { i++; break; }
      if (isAssign(w)) { i++; continue; }
      if (!t.startsWith("-") || t.length === 1) break;
      if (t === "-S" || t === "--split-string") { split = true; arg(); continue; }
      if (t.startsWith("--split-string=") || (t.startsWith("-S") && t.length > 2)) { split = true; if (w.dynamic) dyn = true; i++; continue; }
      if (t === "-u" || t === "--unset" || t === "-C" || t === "--chdir") { arg(); continue; }
      if (t.startsWith("--unset=") || t.startsWith("--chdir=") || (t.startsWith("-u") && t.length > 2) || (t.startsWith("-C") && t.length > 2)) { if (w.dynamic) dyn = true; i++; continue; }
      i++;
    }
    return { next: i, dyn, split };
  }
  if (name === "sudo") {
    const sa = new Set("ughpCTrtURD".split(""));
    const la = new Set("user group host prompt close-from role type other-user command-timeout chdir chroot".split(" "));
    while (i < ws.length) {
      const w = ws[i]!, t = w.text;
      if (t === "--") { i++; break; }
      if (isAssign(w)) { i++; continue; }
      if (t.startsWith("--")) {
        const body = t.slice(2), eq = body.indexOf("="), opt = eq >= 0 ? body.slice(0, eq) : body;
        if (la.has(opt)) { if (eq >= 0) { if (w.dynamic) dyn = true; i++; } else arg(); continue; }
        i++; continue;
      }
      if (t.startsWith("-") && t.length > 1) {
        const chars = t.slice(1), has = [...chars].some((ch) => sa.has(ch)), last = chars[chars.length - 1] ?? "";
        if (has && (chars.length === 1 || sa.has(last))) arg();
        else { if (has && w.dynamic) dyn = true; i++; }
        continue;
      }
      break;
    }
    return { next: i, dyn };
  }
  if (name === "command") {
    let lookup = false;
    while (i < ws.length) {
      const t = ws[i]!.text;
      if (t === "--") { i++; break; }
      if (t === "-v" || t === "-V" || /^-[vV]+$/.test(t)) { lookup = true; i++; break; }
      if (t.startsWith("-") && t.length > 1) { i++; continue; }
      break;
    }
    return { next: i, lookup };
  }
  if (name === "exec") {
    while (i < ws.length) {
      const w = ws[i]!, t = w.text;
      if (t === "--") { i++; break; }
      if (t === "-a") { arg(); continue; }
      if (t.startsWith("-a") && t.length > 2) { if (w.dynamic) dyn = true; i++; continue; }
      if (t.startsWith("-") && t.length > 1) { i++; continue; }
      break;
    }
    return { next: i, dyn };
  }
  if (name === "nohup") {
    while (i < ws.length) { const t = ws[i]!.text; if (t === "--") { i++; break; } if (t.startsWith("-") && t.length > 1) { i++; continue; } break; }
    return { next: i };
  }
  if (name === "nice" || name === "time" || name === "timeout") {
    const sa = name === "nice" ? new Set(["n"]) : name === "time" ? new Set(["f", "o"]) : new Set(["k", "s"]);
    const la = name === "nice" ? new Set(["adjustment"]) : name === "time" ? new Set(["format", "output"]) : new Set(["kill-after", "signal"]);
    while (i < ws.length) {
      const w = ws[i]!, t = w.text;
      if (t === "--") { i++; break; }
      if (!t.startsWith("-") || t.length === 1) break;
      if (t.startsWith("--")) {
        const body = t.slice(2), eq = body.indexOf("="), opt = eq >= 0 ? body.slice(0, eq) : body;
        if (la.has(opt) && eq < 0) arg(); else { if (la.has(opt) && w.dynamic) dyn = true; i++; }
        continue;
      }
      const ch = t[1]!;
      if (sa.has(ch)) { if (t.length === 2) arg(); else { if (w.dynamic) dyn = true; i++; } continue; }
      i++;
    }
    if (name === "timeout" && i < ws.length) i++;
    return { next: i, dyn };
  }
  if (name === "builtin") return { next: start };
  return { next: start };
}

function resolve(words: Word[]): Resolved {
  let i = 0;
  while (i < words.length && !words[i]!.quoted && KEYWORDS.has(words[i]!.text)) i++;
  const cidx: number[] = [], widx: number[] = [];
  let dynWrap = false;
  const none = (): Resolved => ({ ci: -1, cw: null, name: "", dynCmd: false, dynWrap, args: [], cidx, widx });
  while (i < words.length) {
    const w = words[i]!;
    if (isAssign(w)) { i++; continue; }
    if (w.dynamic || w.glob || w.brace) {
      cidx.push(i);
      return { ci: i, cw: w, name: "", dynCmd: true, dynWrap, args: words.slice(i + 1), cidx, widx };
    }
    const base = cmdName(w.text).toLowerCase();
    if (!WRAPPERS.has(base)) {
      cidx.push(i);
      return { ci: i, cw: w, name: base, dynCmd: false, dynWrap, args: words.slice(i + 1), cidx, widx };
    }
    widx.push(i); cidx.push(i);
    const a = advWrapper(base, words, i + 1);
    dynWrap = dynWrap || a.dyn === true || a.split === true;
    if (a.lookup || a.next >= words.length) return none();
    i = a.next;
  }
  return none();
}

function shellC(args: Word[], start = 0): number {
  let i = start;
  while (i < args.length) {
    const t = args[i]!.text;
    if (t === "--") return -1;
    if (/^-[A-Za-z]*c[A-Za-z]*$/.test(t)) return i + 1 < args.length ? i + 1 : -1;
    if (t === "-o" || t === "+o" || t === "-O") { i += 2; continue; }
    if ((t.startsWith("-") && t.length > 1) || /^\+[A-Za-z]+$/.test(t)) { i++; continue; }
    return -1;
  }
  return -1;
}

function normTokens(toks: Tok[], depth: number): string[] {
  const cmds = pipelines(toks), cmdTokens = new Set<number>(), unwrap: Array<{ s: number; e: number; rep: string }> = [];
  for (const pipe of cmds) for (const c of pipe) {
    if (!c.words.length) continue;
    const r = resolve(c.words);
    for (const rel of r.cidx) { const ti = c.widx[rel]; if (ti !== undefined) cmdTokens.add(ti); }
    if (!c.redirs.length && r.ci === 0 && r.cidx.length === 1 && SHELLS.has(r.name)) {
      const bi = shellC(r.args);
      if (bi >= 0) {
        const bodyRel = 1 + bi, bw = c.words[bodyRel];
        if (bw && !bw.dynamic && !bw.subs && !bw.glob && !bw.brace && bodyRel === c.words.length - 1) {
          const s = c.widx[0], e = c.widx[bodyRel];
          if (s !== undefined && e !== undefined) unwrap.push({ s, e, rep: normInternal(bw.text, depth + 1) });
        }
      }
    }
  }
  const out: string[] = [];
  let i = 0;
  while (i < toks.length) {
    const u = unwrap.find((x) => x.s === i);
    if (u) { if (u.rep) out.push(u.rep); i = u.e + 1; continue; }
    const t = toks[i]!;
    if (!t.word) {
      const op = t.op ?? "", nx = toks[i + 1];
      if (/^\d*[><]&$/.test(op) && nx?.word && !nx.word.dynamic && /^(?:\d+|-)$/.test(nx.word.text) && !cmdTokens.has(i + 1)) {
        out.push(`${op}${nx.word.canonical}`); i += 2; continue;
      }
      if (op) out.push(op);
      i++; continue;
    }
    const w = t.word;
    if (cmdTokens.has(i) && !w.dynamic && !w.glob && !w.brace) out.push(cstat(cmdName(w.text) || w.text));
    else out.push(w.canonical);
    i++;
  }
  return out.filter((x) => x !== "");
}

function normInternal(src: string, depth: number): string {
  const raw = String(src ?? "");
  if (!raw.trim()) return "";
  if (depth > MAX_DEPTH) return raw.trim();
  return normTokens(parseShell(raw, depth).toks, depth).join(" ").trim();
}

export function normalizeCommand(command: string): string {
  return normInternal(String(command ?? ""), 0);
}

function sliceTokens(toks: Tok[]): Tok[][] {
  const out: Tok[][] = [];
  let cur: Tok[] = [];
  const flush = (): void => { if (cur.length) out.push(cur); cur = []; };
  for (const t of toks) { if (t.op && !isRedir(t.op)) flush(); else cur.push(t); }
  flush();
  return out;
}

function collectBodies(src: string, depth: number, out: string[]): void {
  if (depth > MAX_DEPTH || !src.trim()) return;
  const parse = parseShell(src, depth), cmds = pipelines(parse.toks), bodies: string[] = [];
  for (const t of parse.toks) if (t.word) for (const b of t.word.bodies) bodies.push(b);
  const addShell = (ws: Word[], start = 0): void => { const bi = shellC(ws, start); if (bi >= 0) { const b = ws[bi]; if (b) bodies.push(b.text); } };
  for (const pipe of cmds) for (const c of pipe) {
    const r = resolve(c.words);
    if (r.ci < 0) continue;
    if (SHELLS.has(r.name)) addShell(r.args);
    if (r.name === "eval" && r.args.length) bodies.push(r.args.map((a) => a.text).join(" "));
    if (r.name === "xargs" || r.name === "find" || r.name === "busybox") {
      for (let k = 0; k < r.args.length; k++) {
        const a = r.args[k]!;
        if (!a.dynamic && !a.glob && SHELLS.has(cmdName(a.text).toLowerCase())) addShell(r.args.slice(k + 1));
      }
    }
  }
  for (const body of bodies) {
    if (!body.trim()) continue;
    const norm = normInternal(body, depth + 1);
    if (norm) out.push(norm);
    for (const slice of sliceTokens(parseShell(body, depth + 1).toks)) {
      const seg = normTokens(slice, depth + 1).join(" ").trim();
      if (seg) out.push(seg);
    }
    collectBodies(body, depth + 1, out);
  }
}

export function extractNestedCommands(command: string): string[] {
  const raw = String(command || "");
  if (!raw.trim()) return [];
  const out: string[] = [];
  collectBodies(raw, 0, out);
  return Array.from(new Set(out));
}

const isDev = (raw: string): boolean => {
  const t = raw.trim().toLowerCase();
  return DEV_SAFE.has(t) || t.startsWith("/dev/fd/") || t.startsWith("/proc/self/fd/");
};

function isCfg(raw: string): boolean {
  const text = String(raw || "").trim().toLowerCase().replace(/\\/g, "/");
  if (!text || isDev(text)) return false;
  const base = text.split("/").filter(Boolean).pop() ?? "";
  if (!base) return false;
  if (CFG_NAMES.has(base) || base.startsWith(".env.")) return true;
  if (/^\.[^/]*(?:rc|ignore|config)(?:\.[^.]+)?$/.test(base)) return true;
  if (base.startsWith("config.") || base.startsWith("config-") || base.startsWith(".config")) return true;
  if (/\.config(?:\.[^.]+)?$/.test(base)) return true;
  if (/\.(?:conf|cfg|ini|toml)$/.test(base)) return true;
  if (/(?:^|\/)\.?(?:config|configs|conf\.d|\.ssh|\.gnupg|\.aws|\.kube|\.docker|\.git)(?:\/|$)/.test(text)) return true;
  return /^\/?(?:private\/)?etc(?:\/|$)/.test(text) || text.includes("/etc/");
}

function redirFinding(redirs: Redir[]): Finding | null {
  for (const r of redirs) {
    if (!isOutRedir(r.op) || !r.target) continue;
    const t = r.target.text.trim();
    if (/^\d*>&$/.test(r.op) && /^(?:\d+|-)$/.test(t)) continue;
    if (isDev(t)) continue;
    if (isCfg(t)) return { pattern: "config_overwrite_redirect", reason: "Shell redirection overwrites a configuration file" };
    if (r.target.dynamic || r.target.glob || r.target.brace) return { pattern: "dynamic_redirect_overwrite", reason: "Redirected output target cannot be determined statically" };
  }
  return null;
}

function shortFlags(ws: Word[]): Set<string> {
  const s = new Set<string>();
  for (const w of ws) if (/^-[^-]/.test(w.text)) for (const ch of w.text.slice(1)) if (/[A-Za-z]/.test(ch)) s.add(ch);
  return s;
}

function gitCheckout(rest: Word[]): Finding | null {
  const stop = rest.findIndex((w) => w.text === "--");
  if (stop >= 0 && rest.length > stop + 1) return { pattern: "git_checkout_discard", reason: "git checkout -- restores files and discards local changes" };
  let force = false, reset = false;
  const ops: Word[] = [];
  for (let i = 0; i < rest.length; i++) {
    if (i === stop) break;
    const w = rest[i]!, t = w.text;
    if (t === "--") break;
    if (t === "-b" || t === "--orphan" || t === "--conflict" || t === "--pathspec-from-file" || t === "-t") { i++; continue; }
    if (t === "-B") { reset = true; i++; continue; }
    if (t.startsWith("--pathspec-from-file=")) continue;
    if (t.startsWith("--")) { if (t === "--force") force = true; else if (t === "--ours" || t === "--theirs") reset = true; continue; }
    if (t.startsWith("-") && t.length > 1) {
      const chars = t.slice(1);
      if (chars.includes("f")) force = true;
      if (chars.includes("B")) reset = true;
      if (chars.endsWith("b") && !chars.includes("B")) i++;
      continue;
    }
    ops.push(w);
  }
  if (force || reset || ops.length >= 2) return { pattern: "git_checkout_discard", reason: "git checkout discards local changes" };
  if (ops.length === 1) {
    const w = ops[0]!, t = w.text, base = t.split("/").pop() ?? "";
    if (w.dynamic || w.glob || w.brace || t === "." || t === "./" || t === ".." || t === "../" || t.startsWith("./") || t.startsWith("../") || t.startsWith("/") || t.startsWith("~") || t.endsWith("/") || isCfg(t) || /\.[^.]*$/.test(base)) {
      return { pattern: "git_checkout_discard", reason: "git checkout restores a path and discards local changes" };
    }
  }
  return null;
}

function gitFinding(args: Word[]): Finding | null {
  if (args.some((a) => a.text === "--help" || a.text === "-h" || a.text === "help")) return null;
  let i = 0;
  const gv = new Set("-C -c --git-dir --work-tree --namespace --config-env --super-prefix --attr-source".split(" "));
  while (i < args.length) {
    const t = args[i]!.text;
    if (!t.startsWith("-")) break;
    if (t === "--") { i++; break; }
    i += gv.has(t) ? 2 : 1;
  }
  if (i >= args.length) return null;
  const sub = args[i]!.text.toLowerCase(), rest = args.slice(i + 1), texts = rest.map((a) => a.text);
  const any = (arr: string[]): boolean => texts.some((t) => arr.includes(t));
  if (sub === "push") return { pattern: "git_destructive_or_push", reason: "Remote push or destructive git operation" };
  if (sub === "reset") return any(["--hard", "--merge"]) ? { pattern: "git_reset_hard", reason: "git reset discards working tree or index changes" } : null;
  if (sub === "restore") return { pattern: "git_restore_discard", reason: "git restore discards working tree changes" };
  if (sub === "checkout") return gitCheckout(rest);
  if (sub === "switch") {
    const f = shortFlags(rest);
    return f.has("f") || f.has("C") || any(["--force", "--discard-changes", "--force-create"])
      ? { pattern: "git_switch_discard", reason: "git switch discards local changes or resets a branch" } : null;
  }
  if (sub === "clean") return shortFlags(rest).has("n") || texts.includes("--dry-run") ? null : { pattern: "git_clean_discard", reason: "git clean removes untracked files" };
  if (sub === "stash") {
    const first = rest.find((w) => !w.text.startsWith("-"))?.text.toLowerCase() ?? "";
    return first === "list" || first === "show" ? null : { pattern: "git_stash_discard", reason: "git stash modifies working tree or stash entries" };
  }
  if (sub === "branch" || sub === "tag") {
    const f = shortFlags(rest);
    if (any(["--delete", "--force"]) || f.has("d") || f.has("D") || f.has("f")) return { pattern: sub === "branch" ? "git_branch_delete" : "git_tag_delete", reason: `git ${sub} deletes or force-moves a ref` };
    return null;
  }
  if (sub === "rm") return { pattern: "git_rm_delete", reason: "git rm removes tracked files" };
  if (sub === "reflog" && ["expire", "delete"].includes(rest[0]?.text.toLowerCase() ?? "")) return { pattern: "git_history_rewrite", reason: "git reflog discards history" };
  if (sub === "filter-branch" || sub === "filter-repo") return { pattern: "git_history_rewrite", reason: "Filters rewrite repository history" };
  if (sub === "update-ref" && (texts.includes("--delete") || shortFlags(rest).has("d"))) return { pattern: "git_history_rewrite", reason: "git update-ref deletes a ref" };
  if (sub === "worktree" && rest[0]?.text.toLowerCase() === "remove") return { pattern: "git_worktree_remove", reason: "git worktree remove deletes a worktree" };
  return null;
}

function rmFinding(args: Word[]): Finding | null {
  let rec = false, force = false, end = false;
  const ops: Word[] = [];
  for (const w of args) {
    const t = w.text;
    if (!end && t === "--") { end = true; continue; }
    if (!end && t.startsWith("--") && t.length > 2) {
      const ln = t.slice(2).split("=")[0] ?? "";
      if (ln && "recursive".startsWith(ln)) rec = true;
      else if (ln && "force".startsWith(ln)) force = true;
      continue;
    }
    if (!end && t.startsWith("-") && t.length > 1) {
      for (const ch of t.slice(1)) { if (ch === "r" || ch === "R") rec = true; else if (ch === "f") force = true; }
      continue;
    }
    ops.push(w);
  }
  const dyn = ops.some((w) => w.dynamic || w.glob || w.brace);
  if (rec) return { pattern: "rm_recursive_delete", reason: "Recursive deletion (rm)" };
  if (dyn) return { pattern: "rm_dynamic_delete", reason: "Deletion target or wildcard cannot be determined statically" };
  if (ops.length >= 2) return { pattern: "rm_batch_delete", reason: force ? "Forced batch deletion (rm)" : "Batch deletion (rm)" };
  if (ops.length === 1 && isCfg(ops[0]!.text)) return { pattern: "config_delete", reason: "Deleting a configuration file" };
  return null;
}

function findFinding(args: Word[], depth: number): Finding | null {
  for (let i = 0; i < args.length; i++) {
    const t = args[i]!.text;
    if (t === "-delete" && !FIND_VAL.has(i > 0 ? args[i - 1]!.text : "")) return { pattern: "find_delete", reason: "find -delete removes matching files" };
    if (t === "-exec" || t === "-execdir" || t === "-ok" || t === "-okdir") {
      const sub: Word[] = [];
      let j = i + 1;
      while (j < args.length && args[j]!.text !== ";" && args[j]!.text !== "+") { sub.push(args[j]!); j++; }
      const f = sub[0];
      if (f) {
        if (f.dynamic || f.glob || f.brace) return { pattern: "dynamic_command", reason: "find -exec command cannot be determined statically" };
        const nm = cmdName(f.text).toLowerCase();
        if (DEL.has(nm)) return { pattern: "find_exec_delete", reason: "find -exec runs a deletion command" };
        if (SHELLS.has(nm) || INTERPS.has(nm)) return { pattern: "dynamic_find_exec", reason: "find -exec runs a shell or interpreter" };
        const r = wordsCmd(sub, depth + 1);
        if (r) return r;
      }
      i = j;
    }
  }
  return null;
}

function xargsFinding(args: Word[], depth: number): Finding | null {
  const longArg = new Set("replace max-lines max-args max-procs delimiter eof max-chars arg-file process-slot-var".split(" "));
  let i = 0;
  while (i < args.length) {
    const t = args[i]!.text;
    if (t === "--") { i++; break; }
    if (t.startsWith("--") && t.length > 2) {
      const eq = t.indexOf("="), name = eq >= 0 ? t.slice(2, eq) : t.slice(2);
      i += longArg.has(name) && eq < 0 ? 2 : 1;
      continue;
    }
    if (t.startsWith("-") && t.length > 1) {
      const chars = t.slice(1);
      let consume = false;
      for (let k = 0; k < chars.length; k++) {
        const ch = chars[k]!;
        if ("ILnPdsEa".includes(ch)) { if (k === chars.length - 1) consume = true; break; }
        if ("ile".includes(ch)) break;
      }
      i += consume ? 2 : 1;
      continue;
    }
    break;
  }
  if (i >= args.length) return null;
  const cw = args[i]!;
  if (cw.dynamic || cw.glob || cw.brace) return { pattern: "dynamic_xargs_command", reason: "xargs command cannot be determined statically" };
  const nm = cmdName(cw.text).toLowerCase();
  if (DEL.has(nm)) return { pattern: "xargs_batch_delete", reason: "xargs runs a deletion command over input" };
  if (SHELLS.has(nm) || INTERPS.has(nm)) return { pattern: "dynamic_xargs_shell", reason: "xargs runs a shell or interpreter" };
  return wordsCmd(args.slice(i), depth + 1);
}

function shellFinding(r: Resolved, c: Cmd, depth: number): Finding | null {
  const args = r.args, bi = shellC(args);
  if (bi >= 0) { const b = args[bi]; return b ? parsedFinding(b.text, depth + 1) : null; }
  for (const rd of c.redirs) if (isInRedir(rd.op) && (!rd.target || !isDev(rd.target.text))) return { pattern: "shell_stdin_script", reason: "Shell executes script from redirected input" };
  let i = 0, stdin = false;
  const pos: Word[] = [];
  while (i < args.length) {
    const t = args[i]!.text;
    if (t === "--") { pos.push(...args.slice(i + 1)); break; }
    if (t === "-s") { stdin = true; i++; continue; }
    if (t === "-o" || t === "+o" || t === "-O") { i += 2; continue; }
    if ((t.startsWith("-") && t.length > 1) || /^\+[A-Za-z]+$/.test(t)) { i++; continue; }
    pos.push(...args.slice(i)); break;
  }
  if (stdin) return { pattern: "shell_stdin_script", reason: "Shell reads script from stdin" };
  const sc = pos[0];
  if (sc && (sc.dynamic || sc.glob || sc.brace)) return { pattern: "dynamic_shell_script", reason: "Shell executes a dynamically determined script" };
  return null;
}

function interpFinding(name: string, args: Word[]): Finding | null {
  const ts = args.map((a) => a.text);
  const f: Finding = { pattern: "dynamic_interpreter_code", reason: "Interpreter executes inline code that cannot be determined statically" };
  if (["python", "python2", "python3", "pypy", "pypy3"].includes(name)) return ts.some((t) => t === "-c" || (t.startsWith("-c") && !t.startsWith("--"))) ? f : null;
  if (["node", "nodejs", "tsx", "ts-node", "bun", "deno"].includes(name)) {
    if (name === "deno" && ts[0] === "eval") return f;
    return ts.some((t) => t === "-e" || t === "--eval" || t === "-p" || t === "--print" || t.startsWith("--eval=") || t.startsWith("--print=") || (/^-[ep]/.test(t) && !t.startsWith("--"))) ? f : null;
  }
  if (name === "perl" || name === "ruby") return ts.some((t) => t.startsWith("-") && !t.startsWith("--") && /[eE]/.test(t.slice(1))) ? f : null;
  if (name === "php") return ts.some((t) => t === "--run" || (t.startsWith("-r") && !t.startsWith("--"))) ? f : null;
  if (["osascript", "lua", "luajit", "rscript", "tclsh", "wish"].includes(name)) return ts.some((t) => t === "-e" || (t.startsWith("-e") && !t.startsWith("--"))) ? f : null;
  if (name === "pwsh" || name === "powershell") return ts.some((t) => ["-c", "-command", "-encodedcommand", "-e", "-enc", "-ec"].includes(t.toLowerCase())) ? f : null;
  return null;
}

function awkFinding(args: Word[]): Finding | null {
  for (const a of args) if (!a.text.startsWith("-") && (/\bsystem\s*\(/i.test(a.text) || /\|\s*(?:getline\b|"|sh\b|bash\b|zsh\b)/i.test(a.text))) return { pattern: "dynamic_awk_exec", reason: "awk program invokes a shell or external command" };
  return null;
}

interface Operands { ops: Word[]; tdir: Word | null; tdirText: string | null; }
function operands(args: Word[], shortArg: string, longArg: string[], tShort?: string, tLong?: string): Operands {
  const ops: Word[] = [], sa = new Set(shortArg.split("")), la = new Set(longArg);
  let tdir: Word | null = null, tdirText: string | null = null, end = false;
  for (let i = 0; i < args.length; i++) {
    const w = args[i]!, t = w.text;
    if (!end && t === "--") { end = true; continue; }
    if (!end && t.startsWith("--") && t.length > 2) {
      const eq = t.indexOf("="), name = eq >= 0 ? t.slice(2, eq) : t.slice(2);
      if (la.has(name)) {
        if (eq >= 0) { if (tLong && name === tLong) { tdir = null; tdirText = t.slice(eq + 1); } }
        else { if (tLong && name === tLong) { tdir = args[i + 1] ?? null; tdirText = tdir ? tdir.text : null; } i++; }
      }
      continue;
    }
    if (!end && t.startsWith("-") && t.length > 1 && t !== "-") {
      const chars = t.slice(1);
      let consume = false;
      for (let k = 0; k < chars.length; k++) {
        const ch = chars[k]!;
        if (sa.has(ch)) {
          if (k === chars.length - 1) { consume = true; if (tShort && ch === tShort) { tdir = args[i + 1] ?? null; tdirText = tdir ? tdir.text : null; } }
          else if (tShort && ch === tShort) { tdir = null; tdirText = chars.slice(k + 1); }
          break;
        }
      }
      if (consume) i++;
      continue;
    }
    ops.push(w);
  }
  return { ops, tdir, tdirText };
}

function checkDest(pattern: string, reason: string, w: Word | null, text: string | null): Finding | null {
  const t = w ? w.text : text ?? "";
  if (!t) return null;
  if (isCfg(t)) return { pattern, reason };
  if (w ? (w.dynamic || w.glob || w.brace) : (t.includes("$") || /[*?]/.test(t))) return { pattern: "dynamic_write_target", reason: "Write destination cannot be determined statically" };
  return null;
}

function sedFinding(args: Word[]): Finding | null {
  let inPlace = false, explicit = false, script = false, end = false;
  const files: Word[] = [];
  for (let i = 0; i < args.length; i++) {
    const w = args[i]!, t = w.text;
    if (!end && t === "--") { end = true; continue; }
    if (!end && t.startsWith("--")) {
      if (t === "--in-place" || t.startsWith("--in-place=")) inPlace = true;
      else if (t === "--expression" || t === "--file") { explicit = true; i++; }
      else if (t.startsWith("--expression=") || t.startsWith("--file=")) explicit = true;
      continue;
    }
    if (!end && t.startsWith("-") && t.length > 1) {
      const chars = t.slice(1);
      if (chars.includes("i")) { inPlace = true; if (t === "-i" && args[i + 1]?.text === "") { i++; continue; } }
      if (chars.includes("e") || chars.includes("f")) { explicit = true; if (t === "-e" || t === "-f" || /[ef]$/.test(chars)) { i++; continue; } }
      continue;
    }
    if (!explicit && !script) { script = true; continue; }
    files.push(w);
  }
  if (!inPlace) return null;
  for (const f of files) {
    if (isCfg(f.text)) return { pattern: "config_overwrite_inplace", reason: "In-place edit modifies a configuration file" };
    if (f.dynamic || f.glob || f.brace) return { pattern: "dynamic_write_target", reason: "In-place edit target cannot be determined statically" };
  }
  return null;
}

function writeFinding(name: string, args: Word[]): Finding | null {
  if (["cp", "mv", "install", "rsync", "ln"].includes(name)) {
    let sa = "tS", la = ["target-directory", "suffix", "backup"];
    if (name === "install") { sa = "mogtS"; la = ["mode", "owner", "group", "target-directory", "suffix", "backup"]; }
    if (name === "rsync") { sa = "e"; la = "rsh exclude include filter files-from exclude-from include-from chmod chown target-directory backup-dir suffix compare-dest copy-dest link-dest log-file temp-dir partial-dir max-size min-size timeout contimeout bwlimit sockopts out-format password-file port address rsync-path".split(" "); }
    const c = operands(args, sa, la, "t", "target-directory");
    let w: Word | null = null, text: string | null = null;
    if (c.tdirText !== null) { w = c.tdir; text = c.tdirText; }
    else if (c.ops.length >= 2) { w = c.ops[c.ops.length - 1] ?? null; text = w ? w.text : null; }
    return checkDest("config_overwrite_copy", "Copy or move overwrites a configuration file", w, text);
  }
  if (name === "tee") {
    for (const o of operands(args, "", []).ops) if (o.text !== "-") { const f = checkDest("config_overwrite_tee", "tee overwrites a configuration file", o, o.text); if (f) return f; }
    return null;
  }
  if (name === "truncate") {
    for (const o of operands(args, "sr", ["size", "reference"]).ops) { const f = checkDest("config_overwrite_truncate", "truncate modifies a configuration file", o, o.text); if (f) return f; }
    return null;
  }
  if (name === "sed") return sedFinding(args);
  if (name === "dd") {
    for (const a of args) if (a.text.startsWith("of=")) {
      const t = a.text.slice(3);
      if (isCfg(t)) return { pattern: "config_overwrite_dd", reason: "dd writes to a configuration file" };
      if (a.dynamic || t.includes("$") || /[*?]/.test(t)) return { pattern: "dynamic_write_target", reason: "dd output target cannot be determined statically" };
    }
    return null;
  }
  if (name === "shred") return args.some((a) => a.text === "--help" || a.text === "--version") || !args.length ? null : { pattern: "secure_delete", reason: "Secure deletion (shred)" };
  return null;
}

function wordsCmd(ws: Word[], depth: number): Finding | null {
  if (!ws.length || depth > MAX_DEPTH) return null;
  const r = resolve(ws);
  if (r.dynCmd || r.dynWrap) return { pattern: "dynamic_command", reason: "Command cannot be determined statically" };
  if (r.ci < 0) return null;
  const empty: Cmd = { words: [], widx: [], redirs: [] };
  return SHELLS.has(r.name) ? shellFinding(r, empty, depth) : invocationFinding(r, depth);
}

function invocationFinding(r: Resolved, depth: number): Finding | null {
  const n = r.name, a = r.args;
  if (n === "rm") return rmFinding(a);
  if (n === "git") return gitFinding(a);
  if (n === "find") return findFinding(a, depth);
  if (n === "xargs") return xargsFinding(a, depth);
  if (n === "eval") return a.length ? { pattern: "dynamic_eval", reason: "eval executes a dynamically constructed command" } : null;
  if (n === "source" || n === ".") {
    for (const w of a) if (w.dynamic || w.glob || w.brace || w.text === "-" || w.text.startsWith("/dev/fd/")) return { pattern: "dynamic_source", reason: "Shell sources a dynamically determined script" };
    return null;
  }
  if (INTERPS.has(n)) { const f = interpFinding(n, a); if (f) return f; }
  if (AWKS.has(n)) { const f = awkFinding(a); if (f) return f; }
  if (n === "busybox" || n === "toybox") return a.length ? wordsCmd(a, depth + 1) : null;
  return writeFinding(n, a);
}

function pipedStdin(name: string, args: Word[]): boolean {
  if (SHELLS.has(name)) {
    if (shellC(args) >= 0) return false;
    for (let i = 0; i < args.length; i++) {
      const t = args[i]!.text;
      if (t === "--") return i + 1 >= args.length;
      if (t === "-s") return true;
      if (t === "-o" || t === "+o" || t === "-O") { i++; continue; }
      if ((t.startsWith("-") && t.length > 1) || /^\+[A-Za-z]+$/.test(t)) continue;
      return false;
    }
    return true;
  }
  if (INTERPS.has(name)) {
    if (args.some((a) => a.text === "-")) return true;
    for (const a of args) {
      const t = a.text;
      if (["-c", "-e", "-m", "-p", "-r", "--eval", "--print", "--command"].includes(t) || t.startsWith("--eval=") || t.startsWith("--print=")) return false;
      if (!t.startsWith("-") && t.length > 0) return false;
    }
    return true;
  }
  return false;
}

function parsedFinding(src: string, depth: number): Finding | null {
  if (depth > MAX_DEPTH || !src.trim()) return null;
  const parse = parseShell(src, depth), cmds = pipelines(parse.toks);
  for (const t of parse.toks) if (t.word) for (const b of t.word.bodies) { const f = parsedFinding(b, depth + 1); if (f) return f; }
  for (const pipe of cmds) for (let ci = 0; ci < pipe.length; ci++) {
    const c = pipe[ci]!, r = resolve(c.words);
    if (r.dynCmd) return { pattern: "dynamic_command", reason: "Command cannot be determined statically" };
    if (r.dynWrap) return { pattern: "dynamic_command", reason: "Wrapper arguments make the command non-deterministic" };
    if (r.ci >= 0) {
      const n = r.name;
      if (ci > 0 && (SHELLS.has(n) || INTERPS.has(n)) && pipedStdin(n, r.args)) return { pattern: "pipe_to_shell", reason: "Command text piped into a shell or interpreter" };
      const f = SHELLS.has(n) ? shellFinding(r, c, depth) : invocationFinding(r, depth);
      if (f) return f;
    }
    const rf = redirFinding(c.redirs);
    if (rf) return rf;
  }
  return null;
}

const DANGEROUS_PATTERNS: ReadonlyArray<{ readonly name: string; readonly reason: string; readonly pattern: RegExp }> = [
  { name: "rm_recursive_root_or_cwd", reason: "Recursive forced deletion targeting root, home, or current/parent directory",
    pattern: /(?:^|\s)rm\s+(?:[^\n]*\s+)?-(?:[a-zA-Z]*r[a-zA-Z]*f|[a-zA-Z]*f[a-zA-Z]*r)(?:\s+(?:--no-preserve-root))?(?:\s+(?:\/|~|\.\.?|\*|\.\*|\.\/\*))(?:\s|$)/i },
  { name: "rm_recursive_any", reason: "Recursive forced deletion (rm -rf)",
    pattern: /(?:^|\s)rm\s+(?:[^\n]*\s+)?-(?:[a-zA-Z]*r[a-zA-Z]*f|[a-zA-Z]*f[a-zA-Z]*r)(?:\s|$)/i },
  { name: "mkfs_format", reason: "Filesystem formatting command (mkfs)", pattern: /(?:^|\s)mkfs(?:\.[a-z0-9]+)?(?:\s|$)/i },
  { name: "dd_raw_device", reason: "Raw block device write (dd)", pattern: /(?:^|\s)dd\s+[^\n]*\bof=\/dev\//i },
  { name: "chmod_world_writable_root", reason: "Recursive world-writable permission change on root or system directory",
    pattern: /(?:^|\s)chmod\s+(?:-[a-zA-Z]*R[a-zA-Z]*\s+)?(?:0?777|a\+rwx)\s+\/(?:\s|$)/i },
  { name: "fork_bomb", reason: "Shell fork bomb pattern", pattern: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/ },
  { name: "pipe_to_shell", reason: "Remote script piped directly into shell", pattern: /\b(?:curl|wget)\b[^\n]*\|\s*(?:bash|sh|zsh|dash)\b/i },
  { name: "git_destructive_or_push", reason: "Destructive git history/working-tree operation or remote push",
    pattern: /\bgit\s+(?:push|reset\s+--hard|checkout\s+(?:--\s+)?\.|clean\s+-[a-zA-Z]*f|branch\s+-D|tag\s+-d)\b/i },
  { name: "system_power_control", reason: "System shutdown/reboot/halt command", pattern: /(?:^|\s)(?:shutdown|reboot|halt|poweroff)(?:\s|$)/i },
];

const HIDDEN_RE = /\(\s*\S|\$\(\s*\S|`\s*\S|\b(?:bash|sh|zsh|dash)\s+(?:-\w+\s+)*-c\s+["']/i;
const HIDDEN_GIT_RE = /\bgit\s+(?:push|commit(?=[^\n]*(?:--amend|-a\b))|reset\s+--hard|checkout\s+(?:--\s+)?\.|clean\b|stash\s+(?:push|apply|pop)|branch\s+-[dD]\b|tag\s+-d\b)/i;

/**
 * 检测隐藏在子壳或 `bash -c` 中的危险 git 操作（对齐 `__olGitPushHidden`）。
 */
export function isHiddenDangerousGitCommand(command: string): boolean {
  const raw = String(command || "");
  if (!HIDDEN_RE.test(raw)) return false;
  const normalized = normalizeCommand(raw);
  if (HIDDEN_GIT_RE.test(normalized)) return true;
  for (const cand of [normalized, ...extractNestedCommands(raw)]) {
    const f = parsedFinding(cand, 0);
    if (f && f.pattern.startsWith("git_")) return true;
  }
  return false;
}

/**
 * 对命令原文与归一化/嵌套展开后的命令统一执行危险判据。
 */
export function isDangerousCommand(command: string): DangerousCommandMatch {
  const raw = String(command || "");
  const normalized = normalizeCommand(raw);
  const nestedCommands = extractNestedCommands(raw);
  const candidates = Array.from(new Set([raw, normalized, ...nestedCommands].filter(Boolean)));
  for (const cand of candidates) for (const rule of DANGEROUS_PATTERNS) {
    if (rule.pattern.test(cand)) return { dangerous: true, normalized, nestedCommands, reason: rule.reason, matchedPattern: rule.name };
  }
  const f = parsedFinding(raw, 0);
  if (f) return { dangerous: true, normalized, nestedCommands, reason: f.reason, matchedPattern: f.pattern };
  if (isHiddenDangerousGitCommand(raw)) return { dangerous: true, normalized, nestedCommands, reason: "Hidden destructive git command inside subshell or nested shell", matchedPattern: "git_hidden_dangerous" };
  return { dangerous: false, normalized, nestedCommands };
}
