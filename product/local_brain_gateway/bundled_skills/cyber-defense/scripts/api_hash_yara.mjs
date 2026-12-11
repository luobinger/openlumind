/**
 * Dynamic API Hashing (Forward Calculation & Rainbow-Table Reversal) and Resilient YARA Rule
 * Synthesis (`api_hash_yara.mjs`).
 *
 * Supports shellcode / evasive loader IAT-hiding schemes (`ror13`, Metasploit/CobaltStrike
 * `msf_ror13`, `djb2`, `fnv1a`, `crc32`) across Windows Win32/NTAPI and macOS/Linux POSIX symbols.
 */

const SENSITIVE_APIS = [
  ["kernel32.dll", "VirtualAlloc"],
  ["kernel32.dll", "VirtualAllocEx"],
  ["kernel32.dll", "VirtualProtect"],
  ["kernel32.dll", "VirtualProtectEx"],
  ["kernel32.dll", "WriteProcessMemory"],
  ["kernel32.dll", "ReadProcessMemory"],
  ["kernel32.dll", "CreateRemoteThread"],
  ["kernel32.dll", "CreateRemoteThreadEx"],
  ["kernel32.dll", "QueueUserAPC"],
  ["kernel32.dll", "OpenProcess"],
  ["kernel32.dll", "CreateProcessA"],
  ["kernel32.dll", "CreateProcessW"],
  ["kernel32.dll", "WinExec"],
  ["kernel32.dll", "LoadLibraryA"],
  ["kernel32.dll", "LoadLibraryW"],
  ["kernel32.dll", "GetProcAddress"],
  ["kernel32.dll", "IsDebuggerPresent"],
  ["kernel32.dll", "CheckRemoteDebuggerPresent"],
  ["kernel32.dll", "CreateToolhelp32Snapshot"],
  ["ntdll.dll", "NtAllocateVirtualMemory"],
  ["ntdll.dll", "NtProtectVirtualMemory"],
  ["ntdll.dll", "NtWriteVirtualMemory"],
  ["ntdll.dll", "NtCreateThreadEx"],
  ["ntdll.dll", "NtUnmapViewOfSection"],
  ["ntdll.dll", "NtCreateSection"],
  ["ntdll.dll", "NtMapViewOfSection"],
  ["ntdll.dll", "NtQueryInformationProcess"],
  ["ntdll.dll", "NtQueueApcThread"],
  ["ntdll.dll", "EtwEventWrite"],
  ["ntdll.dll", "LdrLoadDll"],
  ["amsi.dll", "AmsiScanBuffer"],
  ["amsi.dll", "AmsiOpenSession"],
  ["crypt32.dll", "CryptUnprotectData"],
  ["advapi32.dll", "RegSetValueExA"],
  ["advapi32.dll", "RegSetValueExW"],
  ["advapi32.dll", "OpenProcessToken"],
  ["advapi32.dll", "AdjustTokenPrivileges"],
  ["wininet.dll", "InternetOpenA"],
  ["wininet.dll", "InternetOpenUrlA"],
  ["wininet.dll", "HttpOpenRequestA"],
  ["wininet.dll", "HttpSendRequestA"],
  ["ws2_32.dll", "WSAStartup"],
  ["ws2_32.dll", "WSASocketA"],
  ["ws2_32.dll", "connect"],
  ["user32.dll", "SetWindowsHookExA"],
  ["user32.dll", "SetWindowsHookExW"],
  ["user32.dll", "GetAsyncKeyState"],
  ["user32.dll", "GetClipboardData"],
  ["libc", "ptrace"],
  ["libc", "memfd_create"],
  ["libc", "mprotect"],
  ["libc", "mmap"],
  ["libc", "dlopen"],
  ["libc", "dlsym"],
  ["Security.framework", "SecItemCopyMatching"],
  ["dyld", "NSCreateObjectFileImageFromMemory"],
];

function ror32(val, bits) {
  return ((val >>> bits) | (val << (32 - bits))) >>> 0;
}

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

/** Compute 32-bit unsigned dynamic API hash (`ror13`, `msf_ror13`, `djb2`, `fnv1a`, `crc32`). */
export function computeApiHash(apiName, algorithm = "ror13", moduleName = "") {
  const algo = String(algorithm || "ror13").toLowerCase();
  const nameBytes = Buffer.from(String(apiName || ""), "ascii");

  if (algo === "ror13") {
    let h = 0;
    for (let i = 0; i < nameBytes.length; i++) h = (ror32(h, 13) + nameBytes[i]) >>> 0;
    return h >>> 0;
  }
  if (algo === "msf_ror13") {
    const modUpper = `${String(moduleName || "kernel32.dll").toUpperCase()}\0`;
    let modH = 0;
    for (let i = 0; i < modUpper.length; i++) {
      const code = modUpper.charCodeAt(i) & 0xff;
      modH = (ror32(modH, 13) + code) >>> 0;
      modH = (ror32(modH, 13) + 0) >>> 0;
    }
    let fnH = 0;
    for (let i = 0; i <= nameBytes.length; i++) {
      const b = i < nameBytes.length ? nameBytes[i] : 0;
      fnH = (ror32(fnH, 13) + b) >>> 0;
    }
    return (modH + fnH) >>> 0;
  }
  if (algo === "djb2") {
    let h = 5381;
    for (let i = 0; i < nameBytes.length; i++) h = ((h << 5) + h + nameBytes[i]) >>> 0;
    return h >>> 0;
  }
  if (algo === "fnv1a") {
    let h = 0x811c9dc5;
    for (let i = 0; i < nameBytes.length; i++) {
      h ^= nameBytes[i];
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }
  if (algo === "crc32") {
    let c = 0xffffffff;
    for (let i = 0; i < nameBytes.length; i++) c = CRC32_TABLE[(c ^ nameBytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  throw new Error(`Unsupported API hash algorithm: ${algorithm}`);
}

let _RAINBOW_CACHE = null;
function getApiRainbowTable() {
  if (_RAINBOW_CACHE) return _RAINBOW_CACHE;
  const map = new Map();
  for (const [mod, fn] of SENSITIVE_APIS) {
    for (const algo of ["ror13", "msf_ror13", "djb2", "fnv1a", "crc32"]) {
      const val = computeApiHash(fn, algo, mod);
      const existing = map.get(val) || [];
      existing.push({
        hashHex: `0x${val.toString(16).padStart(8, "0")}`,
        hashUint32: val,
        algorithm: algo,
        module: mod,
        symbol: fn,
      });
      map.set(val, existing);
    }
  }
  _RAINBOW_CACHE = map;
  return map;
}

/** Reverse dynamic API hash constants (`[0x0726774c, "0x91afca54"]` or pseudo-C text) into symbols. */
export function crackApiHashes(inputs) {
  const table = getApiRainbowTable();
  const candidates = [];
  if (Array.isArray(inputs)) {
    for (const item of inputs) {
      const n = typeof item === "number" ? item >>> 0 : Number(String(item).trim()) >>> 0;
      if (Number.isFinite(n) && n !== 0) candidates.push(n);
    }
  } else {
    const text = String(inputs || "");
    for (const m of text.matchAll(/\b0x([0-9a-fA-F]{6,8})\b/g)) {
      candidates.push(parseInt(m[1], 16) >>> 0);
    }
  }
  const matches = [];
  const seen = new Set();
  for (const val of candidates) {
    const hits = table.get(val);
    if (!hits) continue;
    for (const h of hits) {
      const key = `${h.hashHex}:${h.algorithm}:${h.symbol}`;
      if (seen.has(key)) continue;
      seen.add(key);
      matches.push(h);
    }
  }
  return {
    checkedConstants: candidates.length,
    resolvedCount: matches.length,
    matches,
  };
}

function escapeYaraString(s) {
  return String(s || "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/[\r\n\t]/g, " ")
    .slice(0, 140);
}

function uint32ToLeHexSpaced(u32) {
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32LE(u32 >>> 0, 0);
  return [...b].map((x) => x.toString(16).padStart(2, "0").toUpperCase()).join(" ");
}

/** Synthesize a deterministic, low-false-positive YARA hunting rule. */
export function synthesizeYaraRule({
  ruleName = "OpenLumind_Malware_Implant",
  format = "any",
  sha256 = "",
  strings = [],
  apiHashes = [],
  xorStrings = [],
} = {}) {
  const safeName = String(ruleName || "OpenLumind_Malware_Implant")
    .replace(/[^A-Za-z0-9_]/g, "_")
    .replace(/^([0-9])/, "R_$1");
  const lines = [
    `rule ${safeName} {`,
    `  meta:`,
    `    author = "OpenLumind Cyber Arsenal"`,
  ];
  if (sha256) lines.push(`    reference_sha256 = "${escapeYaraString(sha256)}"`);
  lines.push(`    target_format = "${escapeYaraString(format)}"`);

  const strDefs = [];
  const cleanStrings = [...new Set(strings.map((s) => String(s || "").trim()).filter((s) => s.length >= 5))].slice(0, 8);
  cleanStrings.forEach((s, idx) => {
    strDefs.push(`    $s${idx} = "${escapeYaraString(s)}" ascii wide nocase`);
  });

  const cleanXor = [...new Set(xorStrings.map((s) => String(s || "").trim()).filter((s) => s.length >= 6))].slice(0, 4);
  cleanXor.forEach((s, idx) => {
    strDefs.push(`    $x${idx} = "${escapeYaraString(s)}" xor(0x01-0xff) ascii`);
  });

  const cleanHashes = apiHashes.slice(0, 6);
  cleanHashes.forEach((h, idx) => {
    const u = typeof h === "number" ? h >>> 0 : Number(h) >>> 0;
    if (u) strDefs.push(`    $h${idx} = { ${uint32ToLeHexSpaced(u)} }`);
  });

  if (!strDefs.length) strDefs.push(`    $s0 = "VirtualAllocEx" ascii wide`);

  lines.push(`  strings:`, ...strDefs);

  const fmt = String(format || "").toLowerCase();
  let magicGuard = "filesize < 64MB";
  if (fmt.startsWith("pe")) magicGuard = "uint16(0) == 0x5A4D and filesize < 64MB";
  else if (fmt === "elf") magicGuard = "uint32(0) == 0x464C457F and filesize < 64MB";
  else if (fmt.startsWith("macho")) {
    magicGuard = "(uint32(0) == 0xFEEDFACF or uint32(0) == 0xCAFEBABE) and filesize < 64MB";
  }

  const clauses = [];
  if (cleanStrings.length) clauses.push("any of ($s*)");
  if (cleanXor.length) clauses.push("any of ($x*)");
  if (cleanHashes.length >= 2) clauses.push("2 of ($h*)");
  else if (cleanHashes.length === 1) clauses.push("$h0");

  lines.push(`  condition:`, `    ${magicGuard} and (${clauses.join(" or ") || "any of them"})`, `}`);
  return lines.join("\n");
}
