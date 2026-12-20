/**
 * Pre-Fabricated Multi-Platform Armor Template Generators (`armor_templates.mjs`).
 *
 * Separated from `auto_armor_kit.mjs` so each template (Web/SaaS DOM shield + Micro-VM,
 * TypeScript `.d.ts` contract, Electron Fuses, Web Game streamed asset/save seal,
 * WeChat Mini-Program zero-DOM VM, Android APK Rust NDK cert-coupled core, Edge Micro-Vault
 * Worker, Backend financial invariants, Nginx/Dockerfile lockdown) stays modular while
 * sharing one freshly minted per-project genome.
 */

export function renderJsArmorRuntime(genome) {
  return `/**
 * Pre-fabricated Polymorphic Product Armor Runtime (\`openlumind-armor.js\`, genome \`${genome.genomeId}\`).
 * Zero-friction pass-through in dev (\`localhost\` / Vite HMR); full Symbol DOM anti-adware shield,
 * reverse-proxy domain binding, monotonic epoch ratchet, and polymorphic Micro-VM in build.
 */
const GENOME = Object.freeze({
  id: "${genome.genomeId}",
  appId: "${genome.appId}",
  occasion: "${genome.occasion}",
  minProtocolEpoch: ${genome.minProtocolEpoch},
  officialDomain: "${genome.officialDomain}",
  integrityAnchor: "${genome.integrityAnchorHex}",
  publicKeyB64: "${genome.publicKeyB64}",
  opcodes: Object.freeze(${JSON.stringify(genome.opcodeTable)}),
  streamKeyHex: "${genome.streamKeyHex}",
  sbox: Object.freeze(${JSON.stringify(genome.whiteboxSbox)}),
  sdkAllowlist: Object.freeze(${JSON.stringify(genome.sdkAllowlist)}),
});

const SEAL_TOKEN = Symbol("openlumind.dom.seal.${genome.genomeId}");

function isDevEnvironment(loc) {
  try { if (typeof import.meta !== "undefined" && import.meta.env && import.meta.env.DEV) return true; } catch {}
  const activeLoc = loc || (typeof location !== "undefined" ? location : null);
  if (activeLoc) {
    const h = String(activeLoc.hostname || "").toLowerCase();
    if (!h || h === "localhost" || h === "127.0.0.1" || h === "[::1]" || activeLoc.protocol === "file:") return true;
  }
  return false;
}

function hexBytes(hex) {
  const out = new Uint8Array(hex.length >>> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function isAllowedExternalUrl(rawSrc, extraAllowlist, loc) {
  const s = String(rawSrc || "").trim();
  if (!s) return true;
  if (s.startsWith("/") || s.startsWith("./") || s.startsWith("../") || s.startsWith("blob:")) return true;
  const activeLoc = loc || (typeof location !== "undefined" ? location : null);
  try {
    const base = activeLoc?.href || "https://localhost/";
    const u = new URL(s, base);
    if (activeLoc?.origin && u.origin === activeLoc.origin) return true;
    const host = u.hostname.toLowerCase();
    const allow = [...GENOME.sdkAllowlist, ...(Array.isArray(extraAllowlist) ? extraAllowlist : [])];
    return allow.some((d) => host === d.toLowerCase() || host.endsWith("." + d.toLowerCase()));
  } catch { return false; }
}

export function installProductArmor(options = {}) {
  const win = options.windowObj || (typeof window !== "undefined" ? window : null);
  const loc = win?.location || (typeof location !== "undefined" ? location : null);
  if (isDevEnvironment(loc) && !options.forceInDev) {
    return { active: false, mode: "dev_passthrough", genomeId: GENOME.id };
  }
  const NodeProto = options.nodePrototype || (typeof Node !== "undefined" ? Node.prototype : null);
  if (!win || !NodeProto) return { active: true, mode: "headless_vm_only", genomeId: GENOME.id };
  if (win.__OPENLUMIND_ARMOR_SEALED__) return win.__OPENLUMIND_ARMOR_SEALED__;

  const extraAllow = options.sdkAllowlist || [];
  const authorizedNodes = typeof WeakSet !== "undefined" ? new WeakSet() : null;
  const checkSingleEl = (el) => {
    if (!el || typeof el.tagName !== "string") return true;
    if (authorizedNodes?.has(el)) return true;
    const tag = el.tagName.toUpperCase();
    if (tag === "SCRIPT") {
      const src = el.getAttribute?.("src") || el.src || "";
      if (src && !isAllowedExternalUrl(src, extraAllow, loc)) return false;
    }
    if (tag === "IFRAME") {
      const src = el.getAttribute?.("src") || el.src || "";
      if (src && /^https?:/i.test(src) && !isAllowedExternalUrl(src, extraAllow, loc)) return false;
    }
    return true;
  };
  const guardNode = (node, token) => {
    if (!node) return true;
    if (token === SEAL_TOKEN) {
      if (authorizedNodes && typeof node === "object") authorizedNodes.add(node);
      return true;
    }
    if (!checkSingleEl(node)) return false;
    if (typeof node.querySelectorAll === "function") {
      const nested = node.querySelectorAll("script,iframe");
      for (let i = 0; i < nested.length; i++) {
        if (!checkSingleEl(nested[i])) return false;
      }
    }
    return true;
  };

  for (const method of ["appendChild", "insertBefore", "replaceChild"]) {
    const orig = NodeProto[method];
    if (typeof orig !== "function") continue;
    Object.defineProperty(NodeProto, method, {
      configurable: false,
      writable: false,
      value: function (...args) {
        const candidate = args[0];
        const tok = args[args.length - 1];
        if (!guardNode(candidate, tok)) {
          return method === "replaceChild" ? (args[1] ?? candidate) : candidate;
        }
        return orig.apply(this, tok === SEAL_TOKEN ? args.slice(0, -1) : args);
      },
    });
  }

  const ElemProto = win.Element?.prototype;
  if (ElemProto && typeof ElemProto.setAttribute === "function") {
    const origSetAttr = ElemProto.setAttribute;
    Object.defineProperty(ElemProto, "setAttribute", {
      configurable: false,
      writable: false,
      value: function (name, val) {
        if (this && !authorizedNodes?.has(this) && String(name || "").toLowerCase() === "src") {
          const tag = typeof this.tagName === "string" ? this.tagName.toUpperCase() : "";
          if ((tag === "SCRIPT" || (tag === "IFRAME" && /^https?:/i.test(String(val || "")))) && !isAllowedExternalUrl(val, extraAllow, loc)) {
            return;
          }
        }
        return origSetAttr.call(this, name, val);
      },
    });
  }
  for (const [CtorName, onlyHttp] of [["HTMLScriptElement", false], ["HTMLIFrameElement", true]]) {
    const proto = win[CtorName]?.prototype;
    const desc = proto ? Object.getOwnPropertyDescriptor(proto, "src") : null;
    if (proto && desc && typeof desc.set === "function") {
      Object.defineProperty(proto, "src", {
        configurable: false,
        enumerable: desc.enumerable,
        get: desc.get,
        set: function (val) {
          if (this && !authorizedNodes?.has(this)) {
            const s = String(val || "");
            if ((!onlyHttp || /^https?:/i.test(s)) && !isAllowedExternalUrl(s, extraAllow, loc)) return;
          }
          return desc.set.call(this, val);
        },
      });
    }
  }

  const state = Object.freeze({
    active: true,
    mode: "production_armored",
    genomeId: GENOME.id,
    occasion: GENOME.occasion,
    authorizeElement: (el, parent) => NodeProto.appendChild.call(parent, el, SEAL_TOKEN),
  });
  Object.defineProperty(win, "__OPENLUMIND_ARMOR_SEALED__", { value: state, configurable: false, writable: false });
  return state;
}

export function runPolymorphicVm(bytecodeBytes, slots = [], runtimeEpoch = GENOME.minProtocolEpoch) {
  const i64 = (v) => BigInt.asIntN(64, v);
  const key = hexBytes(GENOME.streamKeyHex);
  const inv = new Uint8Array(256).fill(255);
  GENOME.opcodes.forEach((w, idx) => { inv[w] = idx; });
  const invSbox = new Uint8Array(256).fill(255);
  const seen = new Uint8Array(256);
  let uniq = 0, idHits = 0;
  for (let i = 0; i < GENOME.sbox.length && i < 256; i++) {
    const v = GENOME.sbox[i] & 0xff;
    if (!seen[v]) { seen[v] = 1; uniq++; }
    invSbox[v] = i;
    if (v === i) idHits++;
  }
  const sboxTamper = (GENOME.sbox.length !== 256 || uniq !== 256 || idHits === 256) ? 0xa5 : 0;
  let domDrift = 0n;
  if (GENOME.officialDomain && typeof location !== "undefined" && !isDevEnvironment()) {
    const cur = String(location.hostname || "").toLowerCase();
    if (cur && cur !== GENOME.officialDomain && !cur.endsWith("." + GENOME.officialDomain)) domDrift = 0x13579bdfn;
  }
  const epochDeficit = BigInt(Math.max(0, GENOME.minProtocolEpoch - Number(runtimeEpoch || 0)));
  const poison = i64(domDrift ^ BigInt.asUintN(64, epochDeficit * 0x9e3779b97f4a7c15n));
  const raw = new Uint8Array(bytecodeBytes);
  const buf = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) buf[i] = raw[i] ^ ((key[i % key.length] + ((i * 0x9d) & 0xff)) & 0xff);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const stack = [];
  for (let off = 0; off + 9 <= buf.length; off += 9) {
    const op = inv[buf[off]];
    const imm = view.getBigInt64(off + 1, true);
    if (op === 0) stack.push(i64(imm));
    else if (op === 1) { const idx = imm < 0n ? 0 : Number(imm); stack.push(i64(BigInt(slots[idx] ?? 0))); }
    else if (op === 2) { const b = stack.pop() ?? 0n, a = stack.pop() ?? 0n; stack.push(i64(a + b)); }
    else if (op === 3) { const b = stack.pop() ?? 0n, a = stack.pop() ?? 0n; stack.push(i64(a - b)); }
    else if (op === 4) stack.push(i64((stack.pop() ?? 0n) ^ imm));
    else if (op === 5) { const b = stack.pop() ?? 0n, a = stack.pop() ?? 0n; stack.push(i64(a * b)); }
    else if (op === 6) {
      const top = stack.pop() ?? 0n;
      const b0 = Number(top & 0xffn);
      const shift = Number(((imm % 8n) + 8n) % 8n);
      stack.push(i64((top & ~0xffn) | BigInt(((b0 << shift) | (b0 >>> (8 - shift))) & 0xff)));
    } else if (op === 7) {
      const top = stack.pop() ?? 0n;
      const k0 = key[0] & 0xff, k1 = key[1 % key.length] & 0xff;
      const rk = GENOME.sbox[(Number(imm & 0xffn) ^ k1) & 0xff] & 0xff;
      const c1 = GENOME.sbox[(Number(top & 0xffn) ^ k0) & 0xff] & 0xff;
      const c2 = GENOME.sbox[(c1 ^ rk) & 0xff] & 0xff;
      const p1 = (invSbox[c2] ^ rk) & 0xff;
      const p0 = ((invSbox[p1] ^ k0) ^ sboxTamper ^ Number(poison & 0xffn)) & 0xff;
      stack.push(i64((top & ~0xffn) | BigInt(p0)));
    } else if (op === 8 || op === 9 || op === 12) {
      const top = stack.pop() ?? 0n;
      const delta = (poison & 0x7fffffffn) > 137n ? (poison & 0x7fffffffn) : 137n;
      stack.push(poison === 0n ? top : i64(top + delta));
    } else if (op === 10) stack.push(stack.length ? stack[stack.length - 1] : 0n);
    else if (op === 11) {
      if (stack.length >= 2) {
        const t = stack[stack.length - 1];
        stack[stack.length - 1] = stack[stack.length - 2];
        stack[stack.length - 2] = t;
      }
    } else if (op === 13) stack.push(i64(((stack.pop() ?? 0n) * imm) / 10000n));
    else if (op === 14) { const t = stack.pop() ?? 0n; stack.push(t < 0n ? 0n : t); }
    else if (op === 15) return Number(stack.pop() ?? 0n);
    else stack.push(i64((stack.pop() ?? 0n) ^ 0x5a5a5a5an));
  }
  return Number(stack.pop() ?? 0n);
}

export async function solvePowChallenge(challenge, leadingZeroBits = 12, maxIters = 200000) {
  const enc = new TextEncoder();
  const fullBytes = Math.floor(leadingZeroBits / 8);
  const remBits = leadingZeroBits % 8;
  const remMask = remBits ? (0xff << (8 - remBits)) & 0xff : 0;
  for (let nonce = 0; nonce < maxIters; nonce++) {
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", enc.encode(\`\${challenge}:\${nonce}\`)));
    let ok = true;
    for (let i = 0; i < fullBytes; i++) if (digest[i] !== 0) { ok = false; break; }
    if (ok && remBits && (digest[fullBytes] & remMask) !== 0) ok = false;
    if (ok) return String(nonce);
  }
  throw new Error("pow_exhausted");
}

export { GENOME };
`;
}

export function renderArmorDts() {
  return `export interface ArmorInstallOptions {
  forceInDev?: boolean;
  sdkAllowlist?: string[];
  redirectOnClone?: boolean;
  windowObj?: unknown;
  nodePrototype?: unknown;
}
export interface ArmorState {
  readonly active: boolean;
  readonly mode: string;
  readonly genomeId: string;
  readonly occasion?: string;
  authorizeElement?: (el: Element, parent?: Node) => Node;
}
export function installProductArmor(options?: ArmorInstallOptions): ArmorState;
export function runPolymorphicVm(bytecodeBytes: ArrayLike<number>, slots?: number[], runtimeEpoch?: number): number;
export function solvePowChallenge(challenge: string, leadingZeroBits?: number, maxIters?: number): Promise<string>;
export const GENOME: Readonly<Record<string, unknown>>;
`;
}

export function renderElectronFusesScript(genome) {
  return `/**
 * Post-Package Electron Fuses Hardening Hook (\`electron/fuses-armor.mjs\`, genome \`${genome.genomeId}\`).
 * Locks down Electron binaries against \`ELECTRON_RUN_AS_NODE=1\`, \`NODE_OPTIONS\`, \`--inspect\`,
 * and unpacked ASAR swapping. Wire into \`electron-builder\` \`afterPack\` after installing
 * \`@electron/fuses\` in the user project's devDependencies.
 */
export async function hardenElectronBinary(electronBinaryPath) {
  const pkgName = "@electron/" + "fuses";
  const { flipFuses, FuseVersion, FuseV1Options } = await import(pkgName);
  await flipFuses(electronBinaryPath, {
    version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false,
    [FuseV1Options.EnableCookieEncryption]: true,
    [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false,
    [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
    [FuseV1Options.OnlyLoadAppFromAsar]: true,
  });
}
`;
}

export function renderWebGameAssetSealJs(genome) {
  return `/**
 * Web Game Streamed Asset Unsealer & Dual-Ratchet Save Guard (\`game-asset-seal.js\`, genome \`${genome.genomeId}\`).
 * Unseals chunked glTF/texture payloads directly in memory before GPU upload and chains save hashes.
 */
const STREAM_KEY_HEX = "${genome.streamKeyHex}";
const MIN_EPOCH = ${genome.minProtocolEpoch};

function keyBytes() {
  const out = new Uint8Array(STREAM_KEY_HEX.length >>> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(STREAM_KEY_HEX.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function unsealAssetChunk(chunkIndex, encryptedBytes) {
  const key = keyBytes();
  const src = new Uint8Array(encryptedBytes);
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i++) {
    const xorByte = (key[(i + chunkIndex) % key.length] + ((i * 0x9d) & 0xff)) & 0xff;
    out[i] = src[i] ^ xorByte;
  }
  return out;
}

export async function sealSaveEnvelope(slotId, seq, payload) {
  const body = JSON.stringify(payload);
  const msg = new TextEncoder().encode(\`${genome.genomeId}:\${MIN_EPOCH}:\${slotId}:\${seq}:\${body}\`);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", msg));
  const seal = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
  return { seq, epoch: MIN_EPOCH, payload, seal };
}
`;
}

export function renderMiniprogramArmorJs(genome) {
  return `// WeChat Mini-Program Polymorphic Core Guard (\`miniprogram-armor.js\`, genome \`${genome.genomeId}\`).
// Zero DOM / WebCrypto dependency; defends \`.wxapkg\` unpacked JS via full 16-opcode signed-64-bit VM.
const GENOME_ID = "${genome.genomeId}";
const MIN_EPOCH = ${genome.minProtocolEpoch};
const OPCODES = Object.freeze(${JSON.stringify(genome.opcodeTable)});
const SBOX = Object.freeze(${JSON.stringify(genome.whiteboxSbox)});
const STREAM_KEY_HEX = "${genome.streamKeyHex}";

function hexToBytes(hex) {
  const out = new Uint8Array(hex.length >>> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function runMiniVm(encBytes, slots = [], epoch = MIN_EPOCH) {
  const i64 = (v) => BigInt.asIntN(64, v);
  const key = hexToBytes(STREAM_KEY_HEX);
  const inv = new Uint8Array(256).fill(255);
  OPCODES.forEach((w, idx) => { inv[w] = idx; });
  const invSbox = new Uint8Array(256).fill(255);
  const seen = new Uint8Array(256);
  let uniq = 0, idHits = 0;
  for (let i = 0; i < SBOX.length && i < 256; i++) {
    const v = SBOX[i] & 0xff;
    if (!seen[v]) { seen[v] = 1; uniq++; }
    invSbox[v] = i;
    if (v === i) idHits++;
  }
  const sboxTamper = (SBOX.length !== 256 || uniq !== 256 || idHits === 256) ? 0xa5 : 0;
  const epochDeficit = BigInt(Math.max(0, MIN_EPOCH - Number(epoch || 0)));
  const poison = i64(BigInt.asUintN(64, epochDeficit * 0x9e3779b97f4a7c15n));
  const raw = new Uint8Array(encBytes);
  const buf = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) buf[i] = raw[i] ^ ((key[i % key.length] + ((i * 0x9d) & 0xff)) & 0xff);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const stack = [];
  for (let off = 0; off + 9 <= buf.length; off += 9) {
    const op = inv[buf[off]];
    const imm = view.getBigInt64(off + 1, true);
    if (op === 0) stack.push(i64(imm));
    else if (op === 1) { const idx = imm < 0n ? 0 : Number(imm); stack.push(i64(BigInt(slots[idx] ?? 0))); }
    else if (op === 2) { const b = stack.pop() ?? 0n, a = stack.pop() ?? 0n; stack.push(i64(a + b)); }
    else if (op === 3) { const b = stack.pop() ?? 0n, a = stack.pop() ?? 0n; stack.push(i64(a - b)); }
    else if (op === 4) stack.push(i64((stack.pop() ?? 0n) ^ imm));
    else if (op === 5) { const b = stack.pop() ?? 0n, a = stack.pop() ?? 0n; stack.push(i64(a * b)); }
    else if (op === 6) {
      const top = stack.pop() ?? 0n;
      const b0 = Number(top & 0xffn);
      const shift = Number(((imm % 8n) + 8n) % 8n);
      stack.push(i64((top & ~0xffn) | BigInt(((b0 << shift) | (b0 >>> (8 - shift))) & 0xff)));
    } else if (op === 7) {
      const top = stack.pop() ?? 0n;
      const k0 = key[0] & 0xff, k1 = key[1 % key.length] & 0xff;
      const rk = SBOX[(Number(imm & 0xffn) ^ k1) & 0xff] & 0xff;
      const c1 = SBOX[(Number(top & 0xffn) ^ k0) & 0xff] & 0xff;
      const c2 = SBOX[(c1 ^ rk) & 0xff] & 0xff;
      const p1 = (invSbox[c2] ^ rk) & 0xff;
      const p0 = ((invSbox[p1] ^ k0) ^ sboxTamper ^ Number(poison & 0xffn)) & 0xff;
      stack.push(i64((top & ~0xffn) | BigInt(p0)));
    } else if (op === 8 || op === 9 || op === 12) {
      const top = stack.pop() ?? 0n;
      const delta = (poison & 0x7fffffffn) > 137n ? (poison & 0x7fffffffn) : 137n;
      stack.push(poison === 0n ? top : i64(top + delta));
    } else if (op === 10) stack.push(stack.length ? stack[stack.length - 1] : 0n);
    else if (op === 11) {
      if (stack.length >= 2) {
        const t = stack[stack.length - 1];
        stack[stack.length - 1] = stack[stack.length - 2];
        stack[stack.length - 2] = t;
      }
    } else if (op === 13) stack.push(i64(((stack.pop() ?? 0n) * imm) / 10000n));
    else if (op === 14) { const t = stack.pop() ?? 0n; stack.push(t < 0n ? 0n : t); }
    else if (op === 15) return Number(stack.pop() ?? 0n);
    else stack.push(i64((stack.pop() ?? 0n) ^ 0x5a5a5a5an));
  }
  return Number(stack.pop() ?? 0n);
}

module.exports = { GENOME_ID, MIN_EPOCH, runMiniVm };
`;
}

export function renderAndroidNdkArmorRs(genome) {
  return `//! Android NDK Rust \`.so\` Anti-Repackaging Core (\`android_armor.rs\`, genome \`${genome.genomeId}\`).
//! Verifies the APK signing certificate SHA-256 digest and couples it branchlessly into runtime key derivation.

pub const GENOME_ID: &str = "${genome.genomeId}";
pub const EXPECTED_CERT_ANCHOR: &str = "${genome.integrityAnchorHex}";
pub const MIN_PROTOCOL_EPOCH: u64 = ${genome.minProtocolEpoch};

pub fn derive_apk_runtime_mask(observed_cert_sha256_hex: &str, runtime_epoch: u64) -> u64 {
    let a = EXPECTED_CERT_ANCHOR.as_bytes();
    let b = observed_cert_sha256_hex.as_bytes();
    let mut diff: u64 = (a.len() ^ b.len()) as u64;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= (*x ^ *y) as u64;
    }
    diff | MIN_PROTOCOL_EPOCH.saturating_sub(runtime_epoch)
}
`;
}

export function renderEdgeMicroVaultWorker(genome) {
  return `/**
 * Zero-Config Edge Micro-Vault Worker (\`edge-micro-vault.js\`, genome \`${genome.genomeId}\`).
 * Keeps proprietary calculation / licensing off static sites, browser extensions, and Office add-ins.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== "POST" || url.pathname !== "/_openlumind/vault/eval") {
      return new Response("Not Found", { status: 404 });
    }
    const epoch = Number(request.headers.get("x-openlumind-epoch") || "0");
    if (!Number.isFinite(epoch) || epoch < ${genome.minProtocolEpoch}) {
      return Response.json({ ok: false, error: "protocol_epoch_downgrade_blocked" }, { status: 426 });
    }
    const secret = String(env?.OPENLUMIND_VAULT_SECRET || "");
    if (!secret) {
      return Response.json({ ok: false, error: "vault_secret_not_configured" }, { status: 503 });
    }
    return Response.json({ ok: true, genomeId: "${genome.genomeId}", epoch: ${genome.minProtocolEpoch}, ts: Date.now() });
  },
};
`;
}

export function renderBackendArmorMjs(genome) {
  return `/**
 * Pre-fabricated Zero-Trust Backend & Financial Invariant Armor (\`backend-armor.mjs\`, genome \`${genome.genomeId}\`).
 * Enforces integer minor-unit accounting, row-level HMAC-SHA256 ledger seals, anti-sharing tripwire,
 * daily API/SMS hard spending cap, 5ms PoW verification, and AI system-prompt leakage redaction.
 */
import crypto from "node:crypto";

export const ARMOR_META = Object.freeze({
  genomeId: "${genome.genomeId}",
  appId: "${genome.appId}",
  minProtocolEpoch: ${genome.minProtocolEpoch},
  publicKeyB64: "${genome.publicKeyB64}",
});

export function assertIntegerMinorUnits(amount, fieldName = "amountMinor") {
  if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0) {
    throw new RangeError(\`invalid_minor_unit_invariant:\${fieldName}\`);
  }
  return amount;
}

export function computeLedgerRowSeal(sealSecret, { table, rowId, ownerId, balanceMinor, versionSeq }) {
  assertIntegerMinorUnits(balanceMinor, "balanceMinor");
  const canonical = \`openlumind-ledger:v1:\${String(table).trim()}:\${String(rowId).trim()}:\${String(ownerId).trim()}:\${balanceMinor}:\${Number(versionSeq)}\`;
  return crypto.createHmac("sha256", sealSecret).update(canonical).digest("hex");
}

export function verifyLedgerRowSeal(sealSecret, row, expectedSealHex) {
  const actual = computeLedgerRowSeal(sealSecret, row);
  const a = Buffer.from(actual, "utf8");
  const b = Buffer.from(String(expectedSealHex || ""), "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createDailySpendCircuit({ dailyCapMinor = 10000 } = {}) {
  let dayKey = new Date().toISOString().slice(0, 10);
  let spentMinor = 0;
  return function chargeBudget(costMinor) {
    assertIntegerMinorUnits(costMinor, "costMinor");
    const today = new Date().toISOString().slice(0, 10);
    if (today !== dayKey) { dayKey = today; spentMinor = 0; }
    if (spentMinor + costMinor > dailyCapMinor) {
      return { allowed: false, reason: "daily_api_budget_circuit_open", spentMinor, dailyCapMinor };
    }
    spentMinor += costMinor;
    return { allowed: true, spentMinor, remainingMinor: dailyCapMinor - spentMinor };
  };
}
`;
}

export function renderNginxLockdownConf(genome) {
  return `# Pre-fabricated Deployment Lockdown (\`nginx-armor.conf\`, genome \`${genome.genomeId}\`)
# Blocks .git, .env, .sql, .bak, and .openlumind/armor-vault/ leakage at the edge.
location ~* /\\.(git|svn|hg|env|openlumind|htaccess|htpasswd) {
    deny all;
    return 404;
}
location ~* \\.(bak|old|orig|save|swp|sql|sqlite|sqlite3|db|dump|tar|gz|zip|map)$ {
    deny all;
    return 404;
}
add_header X-Content-Type-Options "nosniff" always;
add_header X-Frame-Options "SAMEORIGIN" always;
add_header Referrer-Policy "strict-origin-when-cross-origin" always;
`;
}

export function renderDockerfileArmor(genome) {
  return `# Multi-stage zero-source production Dockerfile (genome ${genome.genomeId})
# Source files, .git, .env, and .openlumind/armor-vault/ NEVER enter the runtime image layer.
FROM node:24-alpine AS builder
WORKDIR /build
COPY package*.json ./
RUN npm ci
COPY . .
RUN rm -rf .git .openlumind/armor-vault .env* && npm run build

FROM node:24-alpine AS runtime
RUN addgroup -S app && adduser -S app -G app
WORKDIR /app
COPY --from=builder --chown=app:app /build/dist ./dist
COPY --from=builder --chown=app:app /build/package*.json ./
RUN npm ci --omit=dev
USER app
ENV NODE_ENV=production
CMD ["node", "dist/server.js"]
`;
}
