import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { brotliCompressSync, deflateRawSync, deflateSync, gzipSync } from "node:zlib";

import {
  BUNDLE_REQUIRED_COVERAGE,
  DEFAULT_REQUIRED_COVERAGE,
  RFC7932_BROTLI_DICT_BYTES,
  RFC7932_BROTLI_DICT_SHA256,
  SOURCE_REQUIRED_COVERAGE,
  RulesError,
  UsageError,
  classifyPath,
  compareSidecarBinaries,
  compileRules,
  createMatcher,
  formatHumanReport,
  isLegacyPath,
  isUnderLegacyDirectory,
  loadRulesFile,
  loadRulesWithMeta,
  loadTrustedRuntimeManifest,
  parseMachOSigningLayout,
  resolveRulesPath,
  validateRules,
  validateTrustedRuntimeMembers,
  verifyNextIndependence,
} from "../scripts/verify-next-independence.mjs";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const APP_ROOT = resolve(TEST_DIR, "..");
const WORKTREE_ROOT = resolve(APP_ROOT, "../..");
const SCRIPT = join(APP_ROOT, "scripts", "verify-next-independence.mjs");
const FIXTURE_BASE = join(APP_ROOT, "target", "test-independence-verifier");
mkdirSync(FIXTURE_BASE, { recursive: true });

const SECRET_SENTINEL = "zz-secret-sentinel-7b41c2";

function baseRules(overrides = {}) {
  return {
    version: 1,
    patterns: [
      { id: "rule-brand", category: "brand", match: "token", values: ["zzbrandalpha", "zzbrandbeta"] },
      { id: "rule-brand-spaced", category: "brand", match: "token", values: ["zz brand two"] },
      { id: "rule-domain", category: "legacy-domain", match: "domain", values: ["zzold-domain.test"] },
      {
        id: "rule-account",
        category: "legacy-account",
        match: "email",
        values: ["zzlegacy-user@zzold-domain.test", "zzgateway-trust@zzold-domain.test"],
      },
    ],
    legacyDirectories: ["product/app/zzlegacy-src", "product/app/zzlegacy-dist"],
    legacyDirectoryFragments: ["zzlegacy-frag"],
    requiredCoverage: [],
    ...overrides,
  };
}

function ruleValues(rules) {
  return [
    ...rules.patterns.flatMap((pattern) => pattern.values),
    ...(rules.legacyDirectories ?? []),
    ...(rules.legacyDirectoryFragments ?? []),
  ];
}

function assertNoRuleLeak(output, rules, extras = []) {
  const haystack = output.toLowerCase();
  for (const value of [...ruleValues(rules), ...extras]) {
    assert.equal(haystack.includes(value.toLowerCase()), false, "output must not expose prohibited values or secrets");
  }
}

function createFixture(t) {
  const dir = mkdtempSync(join(FIXTURE_BASE, "case-"));
  const repo = join(dir, "repo");
  const home = join(dir, "home");
  const tmp = join(dir, "tmp");
  mkdirSync(repo, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(tmp, { recursive: true });
  t.after(() => {
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, repo, home, tmp };
}

function writeRel(repo, rel, content) {
  const abs = join(repo, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  return abs;
}

function writeBuffer(repo, rel, content) {
  const abs = join(repo, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  return abs;
}

function writeRules(dir, rules) {
  const rulesPath = join(dir, "rules.json");
  writeFileSync(rulesPath, JSON.stringify(rules, null, 2));
  return rulesPath;
}

function commandEnv(fixture) {
  return {
    ...process.env,
    HOME: fixture.home,
    TMPDIR: fixture.tmp,
    TMP: fixture.tmp,
    TEMP: fixture.tmp,
    XDG_CACHE_HOME: join(fixture.home, ".cache"),
    XDG_CONFIG_HOME: join(fixture.home, ".config"),
  };
}

function runCli(fixture, args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: WORKTREE_ROOT,
    env: commandEnv(fixture),
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120000,
  });
}

function blockingAt(report, file, line) {
  const target = line == null ? file : `${file}:${line}`;
  return report.blockingFindings.filter((finding) => finding.location === target);
}

function hasKind(findings, kind) {
  return findings.some((finding) => finding.kind === kind);
}

function sha256File(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function createNeutralCoverage(repo) {
  for (const entry of DEFAULT_REQUIRED_COVERAGE) {
    mkdirSync(join(repo, entry.path), { recursive: true });
    writeRel(repo, `${entry.path}/.keep`, "neutral\n");
  }
}

function createSourceCoverage(repo) {
  writeRel(repo, "product/app/src-next/main.tsx", "export const ok = true;\n");
  writeRel(repo, "product/app/src-next/index.html", "<!doctype html><title>OpenLumind</title>\n");
  writeRel(repo, "product/app/src-next/public/notices/notice.txt", "MIT\n");
  writeRel(repo, "product/app/vite.next.config.ts", "export default {};\n");
  writeRel(repo, "product/app/tsconfig.next.json", "{}\n");
  writeRel(repo, "product/app/package.json", JSON.stringify({ dependencies: { "neutral-pkg": "1.0.0" } }));
  writeRel(repo, "product/app/src-tauri/tauri.conf.json", JSON.stringify({ productName: "OpenLumind", identifier: "ai.openlumind" }));
  writeRel(repo, "product/app/src-tauri/tauri.next.conf.json", JSON.stringify({ productName: "OpenLumind Next", identifier: "ai.openlumind.next" }));
  writeRel(repo, "product/app/src-tauri/icons/icon.png", Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  writeRel(repo, "product/local_brain_gateway/bundled_skills/demo/SKILL.md", "# neutral\n");
  writeRel(repo, "product/openlumind_browser/extension/manifest.json", JSON.stringify({ name: "OpenLumind", manifest_version: 3 }));
  writeRel(repo, "product/openlumind_browser/extension/background.js", 'const HOST = "ai.openlumind.browser";\n');
  writeRel(repo, "product/app/dist-next/index.html", "<!doctype html><title>OpenLumind</title>\n");
  writeRel(repo, "product/app/dist-next/assets/main-abc123.js", "export const main = true;\n");
  writeRel(repo, "product/app/node_modules/neutral-pkg/index.js", "export const value = 1;\n");
  writeRel(repo, "product/app/node_modules/neutral-pkg/LICENSE", "MIT\n");
}

function writeExecutableRel(repo, rel, content = "#!/bin/sh\nexit 0\n") {
  const abs = writeRel(repo, rel, content);
  chmodSync(abs, 0o755);
  return abs;
}

function createBundleCoverage(repo, options = {}) {
  const triple = options.triple ?? "aarch64-apple-darwin";
  const extDir = options.extensionDir ?? join(repo, "product/openlumind_browser/extension-next");
  const bundleDir = options.bundleDir ?? join(repo, "product/app/target/release/bundle/macos/OpenLumind Next.app");
  const sidecarPayloads = {
    "automation-server": "#!/bin/sh\n# sidecar-auto\nexit 0\n",
    "openlumind-brain": "#!/bin/sh\n# sidecar-brain\nexit 0\n",
    "openlumind-browser-host": "#!/bin/sh\n# sidecar-host\nexit 0\n",
  };
  for (const [name, payload] of Object.entries(sidecarPayloads)) {
    writeExecutableRel(repo, `product/app/src-tauri/binaries/${name}-${triple}`, payload);
  }
  const manifestJson = JSON.stringify({ name: "OpenLumind", manifest_version: 3 });
  const bgJs = 'const HOST = "ai.openlumind.next.browser";\n';
  mkdirSync(extDir, { recursive: true });
  writeFileSync(join(extDir, "manifest.json"), manifestJson);
  writeFileSync(join(extDir, "background.js"), bgJs);

  const macosDir = join(bundleDir, "Contents", "MacOS");
  const resExtDir = join(bundleDir, "Contents", "Resources", "browser-extension");
  mkdirSync(macosDir, { recursive: true });
  mkdirSync(resExtDir, { recursive: true });
  writeFileSync(
    join(bundleDir, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${options.bundleId ?? "ai.openlumind.next"}</string></dict></plist>\n`,
  );
  const mainBin = join(macosDir, "lumind-ide");
  writeFileSync(mainBin, options.mainPayload ?? "#!/bin/sh\n# main-app\nexit 0\n");
  chmodSync(mainBin, 0o755);
  for (const [name, payload] of Object.entries(sidecarPayloads)) {
    const exe = join(macosDir, name);
    writeFileSync(exe, payload);
    chmodSync(exe, 0o755);
  }
  writeFileSync(join(resExtDir, "manifest.json"), manifestJson);
  writeFileSync(join(resExtDir, "background.js"), bgJs);
  return { extDir, bundleDir };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1);
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.from(entry.data);
    const method = entry.unsupported ? 9 : (entry.method ?? 0);
    const compressed = method === 8 ? deflateRawSync(data) : data;
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    localChunks.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x031e, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(0, 12);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, name);

    offset += local.length + name.length + compressed.length;
  }
  const centralDirectory = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localChunks, centralDirectory, eocd]);
}

function createTar(entries) {
  const blocks = [];
  for (const entry of entries) {
    const header = Buffer.alloc(512, 0);
    Buffer.from(entry.name, "utf8").copy(header, 0, 0, 99);
    header.write("0000644\0", 100, "ascii");
    header.write("0000000\0", 108, "ascii");
    header.write("0000000\0", 116, "ascii");
    const data = Buffer.from(entry.data);
    header.write(`${data.length.toString(8).padStart(11, "0")}\0`, 124, "ascii");
    header.write("00000000000\0", 136, "ascii");
    header.fill(0x20, 148, 156);
    header.write("0", 156, "ascii");
    header.write("ustar\0", 257, "ascii");
    header.write("00", 263, "ascii");
    let checksum = 0;
    for (const byte of header) checksum += byte;
    header.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, "ascii");
    blocks.push(header);
    if (data.length > 0) {
      blocks.push(data);
      const pad = (512 - (data.length % 512)) % 512;
      if (pad > 0) blocks.push(Buffer.alloc(pad, 0));
    }
  }
  blocks.push(Buffer.alloc(1024, 0));
  return Buffer.concat(blocks);
}

test("CLI help and invalid usage return stable exit codes", (t) => {
  const fixture = createFixture(t);
  const help = runCli(fixture, ["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Usage: node scripts\/verify-next-independence\.mjs/);
  assert.match(help.stdout, /Exit codes:/);

  for (const args of [[], ["--unknown"], ["--rules"], ["--rules="], ["--root", "."], ["--rules", "--root", "."]]) {
    const result = runCli(fixture, args);
    assert.equal(result.status, 2, `expected exit 2 for ${JSON.stringify(args)}`);
    assert.match(result.stderr, /verify-next-independence:/);
    assert.equal(result.stdout, "");
  }
});

test("rule validation rejects malformed external rules without echoing values", (t) => {
  const fixture = createFixture(t);
  const invalidCases = [
    [null, /rules root must be a JSON object/],
    [{ version: 2, patterns: [] }, /rules\.version must be 1/],
    [{ version: 1 }, /rules\.patterns must be an array/],
    [{ version: 1, patterns: [] }, /rules\.patterns must not be empty/],
    [{ version: 1, patterns: [{ id: "dup", category: "brand", match: "token", values: ["zzbrandalpha"] }, { id: "dup", category: "brand", match: "token", values: ["zzbrandbeta"] }] }, /must be unique/],
    [{ version: 1, patterns: [{ id: "x", category: "brand", match: "regex", values: ["zzbrandalpha"] }] }, /match must be token, domain, email or path/],
    [{ version: 1, patterns: [{ id: "x", category: "brand", match: "token", values: [] }] }, /values must be a non-empty array/],
    [{ version: 1, patterns: [{ id: "x", category: "brand", match: "token", values: ["zzbrandalpha"] }], legacyDirectories: ["../escape"] }, /must stay inside the repository/],
    [{ version: 1, patterns: [{ id: "x", category: "brand", match: "token", values: ["zzbrandalpha"] }], legacyDirectories: ["/abs/path"] }, /must be repo-relative paths/],
    [{ version: 1, patterns: [{ id: "x", category: "brand", match: "token", values: ["zzbrandalpha"] }], requiredCoverage: [{ path: "../out", kind: "x" }] }, /must stay inside the repository/],
    [{ version: 1, patterns: [{ id: "x", category: "brand", match: "token", values: ["zzbrandalpha"] }], requiredCoverage: [{ path: "product/app/dist-next", kind: "" }] }, /must be a non-empty string/],
  ];
  for (const [rules, expected] of invalidCases) {
    assert.throws(() => validateRules(rules), (error) => error instanceof RulesError && expected.test(error.message));
  }

  const missingPath = join(fixture.dir, "missing-rules.json");
  const missing = runCli(fixture, ["--rules", missingPath, "--root", fixture.repo]);
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /unable to read external rules file/);

  const badJsonPath = join(fixture.dir, "bad.json");
  writeFileSync(badJsonPath, `{"version": 1, "patterns": ["zzbrandalpha"`);
  const badJson = runCli(fixture, ["--rules", badJsonPath, "--root", fixture.repo]);
  assert.equal(badJson.status, 2);
  assert.match(badJson.stderr, /not valid JSON/);
  assert.equal(badJson.stderr.includes("zzbrandalpha"), false);

  const invalidRules = baseRules({ version: 2 });
  const invalidPath = writeRules(fixture.dir, invalidRules);
  const invalidRun = runCli(fixture, ["--rules", invalidPath, "--root", fixture.repo]);
  assert.equal(invalidRun.status, 2);
  assert.match(invalidRun.stderr, /rules\.version must be 1/);
  assert.equal(invalidRun.stderr.includes("zzbrandalpha"), false);

  assert.throws(() => loadRulesFile(invalidPath), (error) => error instanceof RulesError && /rules\.version must be 1/.test(error.message));
  const loaded = loadRulesFile(writeRules(fixture.dir, baseRules()));
  assert.equal(loaded.version, 1);
  assert.equal(validateRules({ version: 1, patterns: loaded.patterns, legacyDirectories: ["product/app/zzlegacy-src"] }).legacyDirectories.length, 1);
  assert.ok(compileRules(baseRules()).tokenMap.size > 0);
});

test("clean fixture passes with full required coverage and direct API parity", (t) => {
  const fixture = createFixture(t);
  createNeutralCoverage(fixture.repo);
  writeRel(fixture.repo, "product/app/src-next/App.tsx", "export function App() { return null; }\n");
  writeRel(fixture.repo, "product/app/dist-next/index.html", "<!doctype html><title>neutral</title>\n");
  writeRel(fixture.repo, "product/app/dist-next/assets/main-neutral.js", "export const main = true;\n");
  writeRel(fixture.repo, "product/app/node_modules/neutral-pkg/index.js", "export const value = 1;\n");
  writeRel(fixture.repo, "product/app/node_modules/neutral-pkg/LICENSE", "MIT\n");
  writeRel(fixture.repo, "product/app/package.json", JSON.stringify({ dependencies: { "neutral-pkg": "1.0.0" } }));

  const rules = baseRules({ requiredCoverage: DEFAULT_REQUIRED_COVERAGE.map((entry) => ({ ...entry })) });
  assert.equal(DEFAULT_REQUIRED_COVERAGE.length, 6);
  const rulesPath = writeRules(fixture.dir, rules);

  const jsonRun = runCli(fixture, ["--rules", rulesPath, "--root", fixture.repo, "--json"]);
  assert.equal(jsonRun.status, 1, "neutral placeholder bundle/sidecar/extension must fail deep artifact checks");
  const failingReport = JSON.parse(jsonRun.stdout);
  assert.ok(failingReport.missingCoverage.length >= 1);

  const sourceOnlyRules = baseRules({
    requiredCoverage: [
      { path: "product/app/dist-next", kind: "next-build-output" },
      { path: "product/app/node_modules", kind: "production-dependencies" },
    ],
  });
  const sourceRulesPath = writeRules(fixture.dir, sourceOnlyRules);
  const okRun = runCli(fixture, ["--rules", sourceRulesPath, "--root", fixture.repo, "--json"]);
  assert.equal(okRun.status, 0, okRun.stderr + okRun.stdout);
  assert.equal(okRun.stderr, "");
  const report = JSON.parse(okRun.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.summary.blockingFindings, 0);
  assert.equal(report.summary.missingCoverage, 0);
  assert.equal(report.summary.partialCoverage, 0);
  assert.equal(report.missingCoverage.length, 0);
  assert.ok(report.summary.filesScanned >= 4);

  const humanRun = runCli(fixture, ["--rules", sourceRulesPath, "--root", fixture.repo]);
  assert.equal(humanRun.status, 0);
  assert.match(humanRun.stdout, /Next independence scan: PASS/);
  assert.equal(humanRun.stderr, "");

  const directA = verifyNextIndependence({ rules: sourceOnlyRules, root: fixture.repo });
  const directB = verifyNextIndependence(sourceOnlyRules, { root: fixture.repo });
  assert.equal(directA.ok, directB.ok);
  assert.deepEqual(directA.summary, directB.summary);
  assert.equal(formatHumanReport(directA).includes("Next independence scan: PASS"), true);
  assert.throws(
    () => verifyNextIndependence({ rules: sourceOnlyRules, root: join(fixture.dir, "missing-root") }),
    (error) => error instanceof UsageError && /root directory does not exist/.test(error.message),
  );
  assert.throws(
    () => verifyNextIndependence({ rules: sourceOnlyRules, root: SCRIPT }),
    (error) => error instanceof UsageError && /root must be a directory/.test(error.message),
  );
});

test("missing required coverage fails, redacts its path and stays non-zero", (t) => {
  const fixture = createFixture(t);
  const rules = baseRules({
    requiredCoverage: [
      { path: "product/app/zzlegacy-dist", kind: "next-build-output" },
      { path: "product/app/dist-next", kind: "next-build-output" },
    ],
  });
  writeRel(fixture.repo, "product/app/dist-next/index.html", "<!doctype html><title>OpenLumind</title>\n");
  writeRel(fixture.repo, "product/app/dist-next/assets/main-abc.js", "export const ok = true;\n");
  const rulesPath = writeRules(fixture.dir, rules);
  const jsonRun = runCli(fixture, ["--rules", rulesPath, "--root", fixture.repo, "--json"]);
  assert.equal(jsonRun.status, 1);
  assertNoRuleLeak(jsonRun.stdout, rules);
  const report = JSON.parse(jsonRun.stdout);
  assert.equal(report.ok, false);
  assert.equal(report.summary.missingCoverage, 1);
  assert.deepEqual(report.missingCoverage, [{ path: "<redacted>", kind: "next-build-output", reason: "missing" }]);

  const humanRun = runCli(fixture, ["--rules", rulesPath, "--root", fixture.repo]);
  assert.equal(humanRun.status, 1);
  assertNoRuleLeak(humanRun.stdout, rules);
  assert.match(humanRun.stdout, /Missing required coverage \(1\):/);
  assert.match(humanRun.stdout, /<redacted>/);
});

test("matcher handles variants, boundaries and ordinary English false positives", () => {
  const rules = baseRules({
    patterns: [
      ...baseRules().patterns,
      { id: "rule-short", category: "short-token", match: "token", values: ["zed"] },
      { id: "rule-path", category: "legacy-path", match: "path", values: ["zzlegacy-pathmark"] },
    ],
    legacyDirectories: ["product/app/zzlegacy-src"],
    legacyDirectoryFragments: ["zzlegacy-frag"],
  });
  const matcher = createMatcher(rules);
  const positive = [
    "zzbrandalpha",
    "ZZBRANDALPHA",
    "zz-brand-alpha",
    "zz_brand_alpha",
    "zz.brand.alpha",
    "zzBrandAlpha",
    "zz br%61ndalpha",
    "zzbr\\u0061ndalpha",
    "zz&#98;randalpha",
    '"zzbr" + "andal" + "pha"',
    "zz brand two",
    "zed",
    "dir/zzlegacy-pathmark/file",
    "https://api.zzold-domain.test/path",
    "mailto:zzlegacy-user@zzold-domain.test",
  ];
  for (const sample of positive) assert.equal(matcher.hasMatch(sample), true, "variant should be detected");
  const negative = [
    "amazed",
    "educate",
    "category",
    "zedx",
    "z ed",
    "zzbrandalphax",
    "zzold-domain.testing",
    "zzlegacy-pathmarkx",
    "neutral product copy",
  ];
  for (const sample of negative) assert.equal(matcher.hasMatch(sample), false, "ordinary text must not match");

  const emailOnly = createMatcher({
    version: 1,
    patterns: [{ id: "mail", category: "legacy-account", match: "email", values: ["zzlegacy-user@zzold-domain.test"] }],
  });
  assert.equal(emailOnly.hasMatch("azzlegacy-user@zzold-domain.test"), false);
  assert.equal(emailOnly.hasMatch("zzlegacy-user@zzold-domain.testing"), false);
  assert.equal(emailOnly.hasMatch("prefix zzlegacy-user@zzold-domain.test suffix"), true);

  const redacted = matcher.redact("before zzbrandalpha after");
  assert.equal(redacted, "before <redacted> after");
  assert.equal(matcher.redact("plain safe text"), "plain safe text");
  assert.equal(matcher.redact("zzbr%61ndalpha"), "<redacted>");
  assert.equal(matcher.redactPath("product/app/zzlegacy-src/a.js"), "<redacted>/a.js");
  assert.equal(matcher.redactPath("other/zzlegacy-frag/x.js"), "other/<redacted>/x.js");
  assert.equal(matcher.redactPath("other/zzlegacy%2Dfrag/x.js"), "other/<redacted>/x.js");
  assert.equal(matcher.redactPath("other/zzbrand%61lpha/x.js"), "other/<redacted>/x.js");
  assert.equal(matcher.redactPath("product/app/src-next/safe.ts"), "product/app/src-next/safe.ts");

  const compiled = compileRules(rules);
  assert.equal(isUnderLegacyDirectory("product/app/zzlegacy-src/legacy.ts", compiled), true);
  assert.equal(isUnderLegacyDirectory("product/app/src-next/legacy.ts", compiled), false);
  assert.equal(matcher.legacyPath("product/app/src-next/zzlegacy-frag-util.ts"), true);
  assert.equal(matcher.legacyPath("product/app/src-next/util.ts"), false);
  assert.deepEqual(matcher.legacyFragmentMatches("a/zzlegacy-frag/b"), ["zzlegacy-frag"]);
});

test("directory rules stay segment-bounded and do not over-redact adjacent Next paths", (t) => {
  const fixture = createFixture(t);
  const rules = baseRules({
    legacyDirectories: ["product/app/zzlegacy-src", "product/app/src"],
    legacyDirectoryFragments: [],
  });
  const matcher = createMatcher(rules);
  const compiled = compileRules(rules);

  const neutralPaths = [
    "product/app/src-next/App.tsx",
    "product/app/src-next",
    "product/app/src-tauri/binaries/app",
    "product/app/src%2Dnext/App.tsx",
  ];
  for (const neutral of neutralPaths) {
    assert.equal(matcher.legacyPath(neutral), false, neutral);
    assert.deepEqual(matcher.legacyFragmentMatches(neutral), [], neutral);
    assert.equal(matcher.redactPath(neutral), neutral, neutral);
    assert.equal(isUnderLegacyDirectory(neutral, compiled), false, neutral);
  }

  assert.equal(matcher.legacyPath("product/app/src/legacy.ts"), true);
  assert.deepEqual(matcher.legacyFragmentMatches("product/app/src/legacy.ts"), ["product/app/src"]);
  assert.deepEqual(matcher.legacyFragmentMatches('see "product/app/src" here'), ["product/app/src"]);
  assert.deepEqual(matcher.legacyFragmentMatches("product/app/src-next/App.tsx"), []);
  assert.deepEqual(matcher.legacyFragmentMatches("product/app/src%2Findex.ts"), ["product/app/src"]);
  assert.equal(matcher.redactPath("product/app/src/legacy.ts"), "<redacted>/legacy.ts");
  assert.equal(matcher.redactPath("other/product/app/src/legacy.ts"), "other/<redacted>/legacy.ts");
  assert.equal(matcher.redactPath("product/app/src%2Findex.ts"), "<redacted>");

  writeRel(fixture.repo, "product/app/src-next/real.ts", "export const ok = true;\n");
  writeRel(fixture.repo, "product/app/src-next/imports.ts", [
    'import legacy from "/opt/product/app/src/legacy.js";',
    'import safe from "/opt/product/app/src-next/safe.js";',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/src/legacy.ts", "export const old = true;\n");
  writeRel(fixture.repo, "design/status/HANDOFF.md", 'Current note: moved from "product/app/src" directory.\n');
  writeRel(fixture.repo, "design/status/neutral.md", "Next lives in product/app/src-next and product/app/src-tauri.\n");
  symlinkSync("./real.ts", join(fixture.repo, "product/app/src-next/link-safe"));
  symlinkSync("../src", join(fixture.repo, "product/app/src-next/link-legacy-dir"));

  const report = verifyNextIndependence({ rules, root: fixture.repo });
  const buildFindings = report.blockingFindings.filter((finding) => finding.category === "build-input");
  assert.deepEqual(buildFindings.map((finding) => finding.location), ["product/app/src-next/imports.ts:1"]);
  assert.ok(report.blockingFindings.some((finding) => finding.location === "design/status/HANDOFF.md:1" && finding.category === "legacy-path"));
  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("design/status/neutral.md")), false);
  assert.equal(report.blockingFindings.some((finding) => finding.location === "product/app/src-next/link-safe"), false);
  assert.ok(report.blockingFindings.some((finding) => finding.category === "symlink" && finding.location === "product/app/src-next/link-legacy-dir"));
});

test("path classification separates active, frozen, history, attribution and dependency classes", (t) => {
  const fixture = createFixture(t);
  writeRel(fixture.repo, "product/app/package.json", JSON.stringify({
    dependencies: { "zz-prod": "1.0.0", "@scope/zz-scoped": "1.0.0" },
    devDependencies: { "zz-dev": "1.0.0" },
  }));
  writeRel(fixture.repo, "product/app/package-lock.json", JSON.stringify({
    packages: {
      "node_modules/zz-prod": { dev: false },
      "node_modules/zz-scoped": { dev: false },
      "node_modules/zz-dev": { dev: true },
      "node_modules/zz-lock-dev": { dev: true },
    },
  }));
  const rules = baseRules();
  const compiled = compileRules(rules);
  const context = { root: fixture.repo, compiled };
  const cases = [
    ["product/app/src-next/App.tsx", "active", true],
    ["product/app/zzlegacy-src/legacy.ts", "frozen-legacy", false],
    ["product/app/zzlegacy-src/dist-next/out.js", "build-artifact", true],
    ["product/app/dist-next/assets/app.js", "build-artifact", true],
    ["design/archive/old.md", "history-docs", false],
    ["product/recon/notes.md", "history-docs", false],
    ["product/recon/mse/report.md", "active", true],
    ["design/status/HANDOFF.md", "active", true],
    ["product/server/prompts/system.txt", "active", true],
    ["product/server/prompts/history/old.md", "active", true],
    ["product/openlumind_browser/extension/manifest.json", "active", true],
    ["product/openlumind_browser/extension-next/manifest.json", "build-artifact", true],
    ["product/app/test/example.test.mjs", "test-tooling", false],
    ["product/app/public/tests/helper.js", "active", true],
    ["product/app/vendor/lib/LICENSE", "third-party-attribution", false],
    ["product/app/vendor/lib/index.js", "active", true],
    ["product/app/node_modules/zz-prod/index.js", "production-dependency", true],
    ["product/app/node_modules/zz-prod/LICENSE", "third-party-attribution", false],
    ["product/app/node_modules/zz-dev/index.js", "dev-dependency", false],
    ["product/app/node_modules/zz-lock-dev/index.js", "dev-dependency", false],
    ["product/app/node_modules/@scope/zz-scoped/index.js", "production-dependency", true],
    ["product/app/node_modules/zz-unknown/index.js", "production-dependency", true],
  ];
  for (const [rel, classification, blocking] of cases) {
    const result = classifyPath(rel, context);
    assert.equal(result.classification, classification, rel);
    assert.equal(result.blocking, blocking, rel);
  }
});

test("build inputs are extracted from imports, styles, markup, configs, scripts and native code", (t) => {
  const fixture = createFixture(t);
  const rules = baseRules();
  writeRel(fixture.repo, "product/app/src-next/imports.ts", [
    'import a from "../zzlegacy-src/a.js";',
    'export { b } from \'../zzlegacy-src/b.js\';',
    'const c = import("../zzlegacy-src/c.js");',
    'const d = import(`../zzlegacy-src/${name}.js`);',
    'const e = require("../zzlegacy-src/e.js");',
    'const f = new URL("../zzlegacy-src/f.png", import.meta.url);',
    'const g = import.meta.glob(["../zzlegacy-src/**/*.ts"]);',
    'const h = path.join(__dirname, "..", "zzlegacy-src", "h.js");',
    'const i = import("../zzlegacy-src");',
    'const j = fetch("../zzlegacy-src/j.json");',
    'const k = import("..%2Fzzlegacy-src/k.js");',
    'const ok = import("./safe-local.js");',
    '// const commented = import.meta.glob(["../zzlegacy-frag/**"]);',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/src-next/styles.css", [
    '@import "../zzlegacy-src/site.css";',
    '.a { background: url("../zzlegacy-src/bg.png"); }',
    '.b { background: url(../zzlegacy-frag/icon.svg); }',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/src-next/index.html", [
    '<script src="../zzlegacy-src/app.js"></script>',
    "<link href='../zzlegacy-src/site.css' rel=\"stylesheet\">",
    "<img src=../zzlegacy-src/plain.png>",
    '<img srcset="../zzlegacy-src/a.png 1x, ../zzlegacy-src/b.png 2x">',
    '<a href="../zzlegacy-frag/page.html">x</a>',
    '<img src="../zzlegacy&#45;src/encoded.png">',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/vite.next.config.ts", [
    'import { resolve } from "node:path";',
    "export default {",
    '  build: { outDir: "zzlegacy-frag" },',
    '  resolve: { alias: { "@": "./zzlegacy-src", legacyKit: "../zzlegacy-src/kit", "zzlegacy-frag": "../safe-dir" } },',
    "};",
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/tsconfig.next.json", JSON.stringify({
    compilerOptions: { paths: { "@zzlegacy-frag/*": ["./zzlegacy-src/*"] } },
  }, null, 2));
  writeRel(fixture.repo, "product/app/src-tauri/tauri.conf.json", JSON.stringify({
    build: {
      frontendDist: "../zzlegacy-dist",
      beforeBuildCommand: "cp -r ../zzlegacy-src dist",
    },
    bundle: { externalBin: ["../zzlegacy-src/sidecar"] },
  }, null, 2));
  writeRel(fixture.repo, "product/app/package.json", JSON.stringify({
    scripts: { build: "node scripts/copy.mjs ../zzlegacy-src" },
  }, null, 2));
  writeRel(fixture.repo, "product/app/scripts/copy.py", [
    "from pathlib import Path",
    'target = Path("..") / "zzlegacy-src" / "files"',
    'other = os.path.join("..", "zzlegacy-src", "more")',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/scripts/build.sh", "cp -r ../zzlegacy-src ./out\n");
  writeRel(fixture.repo, "product/app/src-tauri/src/helper.rs", 'fn run() { let p = Path::new("..").join("zzlegacy-src").join("data"); }\n');
  writeRel(fixture.repo, "product/app/packaging/app.spec", "datas = [('../zzlegacy-src/assets', 'assets')]\n");

  const report = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(report.ok, false);
  for (let line = 1; line <= 11; line += 1) {
    const findings = blockingAt(report, "product/app/src-next/imports.ts", line);
    assert.ok(findings.some((finding) => finding.category === "build-input"), `line ${line} should produce a build input finding`);
  }
  assert.equal(blockingAt(report, "product/app/src-next/imports.ts", 4).filter((f) => f.kind === "dynamic-import").length, 1);
  assert.equal(hasKind(blockingAt(report, "product/app/src-next/imports.ts", 12), "import"), false);
  assert.equal(hasKind(blockingAt(report, "product/app/src-next/imports.ts", 13), "glob"), false);
  assert.equal(hasKind(blockingAt(report, "product/app/src-next/imports.ts", 9), "dynamic-import"), true);
  assert.equal(hasKind(blockingAt(report, "product/app/src-next/imports.ts", 11), "dynamic-import"), true);

  assert.equal(hasKind(blockingAt(report, "product/app/src-next/styles.css", 1), "css-import"), true);
  assert.equal(hasKind(blockingAt(report, "product/app/src-next/styles.css", 2), "css-url"), true);
  assert.equal(hasKind(blockingAt(report, "product/app/src-next/styles.css", 3), "css-url"), true);

  for (let line = 1; line <= 6; line += 1) {
    const findings = blockingAt(report, "product/app/src-next/index.html", line);
    assert.equal(hasKind(findings, "html-attr"), true, `html line ${line}`);
    assert.equal(findings.some((finding) => finding.category === "legacy-path"), false, `html line ${line} must not double report generic paths`);
  }
  assert.equal(blockingAt(report, "product/app/src-next/index.html", 4).filter((f) => f.kind === "html-attr").length, 2);

  const viteFindings = blockingAt(report, "product/app/vite.next.config.ts", 3);
  assert.equal(hasKind(viteFindings, "config-dir"), true);
  const viteLine4 = blockingAt(report, "product/app/vite.next.config.ts", 4);
  assert.ok(viteLine4.some((f) => f.kind === "config-path"));
  assert.ok(viteLine4.some((f) => f.kind === "config-alias"));
  assert.equal(blockingAt(report, "product/app/tsconfig.next.json", 4).some((f) => f.kind === "config-alias"), true);
  assert.equal(blockingAt(report, "product/app/tsconfig.next.json", 5).some((f) => f.kind === "config-path"), true);
  assert.equal(blockingAt(report, "product/app/src-tauri/tauri.conf.json", 3).some((f) => f.kind === "config-path"), true);
  assert.equal(blockingAt(report, "product/app/src-tauri/tauri.conf.json", 4).some((f) => f.kind === "script-path"), true);
  assert.equal(blockingAt(report, "product/app/src-tauri/tauri.conf.json", 4).some((f) => f.kind === "config-path"), false);
  assert.equal(blockingAt(report, "product/app/src-tauri/tauri.conf.json", 8).some((f) => f.kind === "config-path"), true);
  assert.equal(hasKind(blockingAt(report, "product/app/package.json", 3), "script-path"), true);
  assert.equal(hasKind(blockingAt(report, "product/app/scripts/copy.py", 2), "path-join"), true);
  assert.equal(hasKind(blockingAt(report, "product/app/scripts/copy.py", 3), "path-join"), true);
  assert.equal(blockingAt(report, "product/app/scripts/build.sh", 1).some((f) => f.category === "build-input"), true);
  assert.equal(hasKind(blockingAt(report, "product/app/src-tauri/src/helper.rs", 1), "path-join"), true);
  assert.equal(blockingAt(report, "product/app/packaging/app.spec", 1).some((f) => f.category === "build-input"), true);
});

test("content, comments, names, resources, persistence, docs, dependencies and secrets classify correctly", (t) => {
  const fixture = createFixture(t);
  const rules = baseRules({
    patterns: [
      ...baseRules().patterns,
      { id: "rule-short", category: "short-token", match: "token", values: ["zed"] },
    ],
  });
  writeRel(fixture.repo, "product/app/package.json", JSON.stringify({
    dependencies: { "zz-prod": "1.0.0" },
    devDependencies: { "zz-dev": "1.0.0" },
  }));
  writeRel(fixture.repo, "product/app/package-lock.json", JSON.stringify({
    packages: {
      "node_modules/zz-prod": { dev: false },
      "node_modules/zz-dev": { dev: true },
      "node_modules/zz-lock-dev": { dev: true },
    },
  }));

  writeRel(fixture.repo, "product/app/src-next/app.ts", [
    'export const brand = "zzbrandalpha";',
    "// comment keeps zzbrandbeta visible",
    'export const spaced = "zz brand two";',
    'export const mail = "zzlegacy-user@zzold-domain.test";',
    'export const host = "https://api.zzold-domain.test/v1";',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/src-next/english.ts", [
    'export const words = "amazed educate category zedx z ed zzbrandalphax zzold-domain.testing";',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/local_brain_gateway/data/store.json", JSON.stringify({
    storageKey: "zzbrandalpha",
    "zzlegacy-frag": "state",
  }, null, 2));
  writeRel(fixture.repo, "product/local_brain_gateway/config/trusted.json", JSON.stringify({
    trusted: ["zzgateway-trust@zzold-domain.test"],
  }, null, 2));
  writeRel(fixture.repo, "product/app/src-tauri/src/main.rs", "// native zzbrandalpha marker\nfn main() {}\n");
  writeRel(fixture.repo, "product/server/gateway/trust.json", JSON.stringify({ account: "zzlegacy-user@zzold-domain.test" }));
  writeRel(fixture.repo, "product/openlumind_browser/extension/manifest.json", JSON.stringify({ name: "zzbrandalpha" }));
  writeRel(fixture.repo, "product/local_brain_gateway/bundled_skills/demo/SKILL.md", "# skill zzbrandalpha\n");
  writeRel(fixture.repo, "product/local_brain_gateway/legacy_resources/template.txt", "zzbrandalpha\n");
  writeRel(fixture.repo, "product/server/prompts/system.txt", "zzbrandalpha\n");
  writeRel(fixture.repo, "product/app/src-next/generated/client.ts", 'export const name = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/src-next/brand-dir/zzbrandalpha-helper.ts", "export const ok = true;\n");
  writeRel(fixture.repo, "product/app/src-next/legacy-dir/zzlegacy-frag-util.ts", "export const ok = true;\n");

  writeRel(fixture.repo, "product/app/zzlegacy-src/legacy.ts", 'export const legacy = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/zzlegacy-src/dist-next/out.js", 'export const bundled = "zzbrandalpha";\n');
  writeRel(fixture.repo, "design/archive/old.md", "historical zzbrandalpha note\n");
  writeRel(fixture.repo, "product/recon/notes.md", "historical zzbrandalpha note\n");
  writeRel(fixture.repo, "product/app/docs/history/old.md", "historical zzbrandalpha note\n");
  writeRel(fixture.repo, "design/status/HANDOFF.md", "current zzbrandalpha note\n");
  writeRel(fixture.repo, "product/app/test/fixture.test.mjs", 'const value = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/public/tests/helper.js", 'const value = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/vendor/lib/LICENSE", "third party zzbrandalpha\n");
  writeRel(fixture.repo, "product/app/vendor/lib/index.js", 'const value = "zzbrandalpha";\n');

  writeRel(fixture.repo, "product/app/node_modules/zz-prod/index.js", 'export const value = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/node_modules/zz-prod/LICENSE", "MIT zzbrandalpha\n");
  writeRel(fixture.repo, "product/app/node_modules/zz-prod/assets/zzbrandalpha.js", "export const neutral = 1;\n");
  writeRel(fixture.repo, "product/app/node_modules/zz-dev/index.js", 'export const value = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/node_modules/zz-lock-dev/index.js", 'export const value = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/node_modules/zz-unknown/index.js", 'export const value = "zzbrandalpha";\n');

  writeRel(fixture.repo, ".env", `TOKEN=${SECRET_SENTINEL}\nBRAND=zzbrandalpha\n`);
  writeRel(fixture.repo, "product/app/src-tauri/keys/server.pem", `key ${SECRET_SENTINEL} zzbrandalpha\n`);

  const report = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(report.ok, false);
  assert.equal(report.summary.skippedSecrets, 2);
  assert.equal(report.classifications.active > 0, true);
  assert.equal(report.classifications["frozen-legacy"] >= 1, true);
  assert.equal(report.classifications["history-docs"] >= 3, true);
  assert.equal(report.classifications["test-tooling"] >= 1, true);
  assert.equal(report.classifications["third-party-attribution"] >= 2, true);
  assert.equal(report.classifications["production-dependency"] >= 3, true);
  assert.equal(report.classifications["dev-dependency"] >= 2, true);
  assert.equal(report.classifications["build-artifact"] >= 1, true);

  assert.equal(hasKind(blockingAt(report, "product/app/src-next/app.ts", 1), "text"), true);
  assert.equal(hasKind(blockingAt(report, "product/app/src-next/app.ts", 2), "text"), true);
  assert.ok(blockingAt(report, "product/app/src-next/app.ts", 3).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/app/src-next/app.ts", 4).some((finding) => finding.category === "legacy-account"));
  assert.ok(blockingAt(report, "product/app/src-next/app.ts", 5).some((finding) => finding.category === "legacy-domain"));
  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/src-next/english.ts")), false);

  assert.ok(blockingAt(report, "product/local_brain_gateway/data/store.json", 2).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/local_brain_gateway/data/store.json", 3).some((finding) => finding.category === "legacy-path"));
  assert.ok(blockingAt(report, "product/local_brain_gateway/config/trusted.json", 3).some((finding) => finding.category === "legacy-account"));
  assert.ok(blockingAt(report, "product/app/src-tauri/src/main.rs", 1).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/server/gateway/trust.json", 1).some((finding) => finding.category === "legacy-account"));
  assert.ok(blockingAt(report, "product/openlumind_browser/extension/manifest.json", 1).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/local_brain_gateway/bundled_skills/demo/SKILL.md", 1).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/local_brain_gateway/legacy_resources/template.txt", 1).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/server/prompts/system.txt", 1).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/app/src-next/generated/client.ts", 1).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/app/src-next/brand-dir/<redacted>").some((finding) => finding.kind === "path-name" && finding.category === "brand"));
  assert.ok(blockingAt(report, "product/app/src-next/legacy-dir/<redacted>").some((finding) => finding.kind === "path-name" && finding.category === "legacy-path"));
  assert.ok(blockingAt(report, "design/status/HANDOFF.md", 1).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/app/public/tests/helper.js", 1).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/app/vendor/lib/index.js", 1).some((finding) => finding.category === "brand"));

  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/zzlegacy-src/legacy.ts")), false);
  assert.ok(blockingAt(report, "<redacted>/dist-next/out.js", 1).some((finding) => finding.category === "brand"));
  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("design/archive/old.md")), false);
  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("product/recon/notes.md")), false);
  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/docs/history/old.md")), false);
  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/test/fixture.test.mjs")), false);
  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/vendor/lib/LICENSE")), false);
  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/node_modules/zz-prod/LICENSE")), false);

  assert.ok(blockingAt(report, "product/app/node_modules/zz-prod/index.js", 1).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/app/node_modules/zz-prod/assets/<redacted>").length >= 1);
  assert.ok(blockingAt(report, "product/app/node_modules/zz-unknown/index.js", 1).some((finding) => finding.category === "brand"));
  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/node_modules/zz-dev/")), false);
  assert.equal(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/node_modules/zz-lock-dev/")), false);

  assert.equal(report.blockingFindings.some((finding) => finding.location.includes(".env")), false);
  assert.equal(report.blockingFindings.some((finding) => finding.location.includes("server.pem")), false);
  assertNoRuleLeak(JSON.stringify(report), rules, [SECRET_SENTINEL]);
});

test("binary strings, UTF-16 payloads and ZIP, gzip and tar archives stay bounded and scanned", (t) => {
  const fixture = createFixture(t);
  const rules = baseRules();
  writeRel(fixture.repo, "product/app/dist-next/assets/app.js", 'export const marker = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/dist-next/assets/zzbrandalpha.js", "export const neutral = 1;\n");
  writeBuffer(fixture.repo, "product/app/dist-next/strings.bin", Buffer.concat([
    Buffer.from([0x00, 0x01, 0x02]),
    Buffer.from("prefix zzbrandbeta suffix", "latin1"),
    Buffer.from([0x00, 0x03]),
  ]));
  writeBuffer(fixture.repo, "product/app/dist-next/wide.bin", Buffer.concat([
    Buffer.from([0x01, 0x02]),
    Buffer.from("zzbrandalpha", "utf16le"),
    Buffer.from([0x03, 0x04]),
  ]));
  writeBuffer(fixture.repo, "product/app/dist-next/bom.txt", Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from("zzbrandalpha", "utf16le"),
  ]));
  writeBuffer(fixture.repo, "product/app/dist-next/payload.dat", Buffer.concat([
    Buffer.from([0x00, 0x7f]),
    Buffer.from("binary zzbrandbeta payload", "latin1"),
    Buffer.from([0x00]),
  ]));
  writeBuffer(fixture.repo, "product/app/dist-next/archive-stored.zip", createZip([
    { name: "zzlegacy-frag/pkg.txt", data: "stored zzbrandalpha", method: 0 },
    { name: "zzbrandalpha.txt", data: "neutral member", method: 0 },
  ]));
  writeBuffer(fixture.repo, "product/app/dist-next/archive-deflate.zip", createZip([
    { name: "deflated.js", data: "compressed zzbrandbeta payload", method: 8 },
  ]));
  writeBuffer(fixture.repo, "product/app/dist-next/bundle.js.gz", gzipSync(Buffer.from("gzip zzbrandalpha payload")));
  writeBuffer(fixture.repo, "product/app/dist-next/bundle.tar", createTar([
    { name: "zzlegacy-frag/inside.txt", data: "tar zzbrandalpha payload" },
  ]));
  writeBuffer(fixture.repo, "product/app/dist-next/unsupported.zip", createZip([
    { name: "zzbrandalpha.bin", data: "not deflate", method: 0, unsupported: true },
  ]));

  const report = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(report.ok, false);
  assert.ok(report.summary.archivesScanned >= 5);
  assert.ok(report.summary.binaryFiles >= 3);
  assert.equal(report.summary.partialCoverage >= 1, true);
  assert.ok(report.partials.some((entry) => entry.reason === "unsupported-compression"));

  assert.ok(blockingAt(report, "product/app/dist-next/assets/app.js", 1).some((finding) => finding.category === "brand"));
  assert.ok(blockingAt(report, "product/app/dist-next/assets/<redacted>").some((finding) => finding.kind === "path-name" && finding.category === "brand"));
  assert.ok(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/dist-next/strings.bin") && finding.kind === "binary-string" && finding.category === "brand"));
  assert.ok(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/dist-next/wide.bin") && finding.kind === "binary-string" && finding.category === "brand"));
  assert.ok(blockingAt(report, "product/app/dist-next/bom.txt", 1).some((finding) => finding.category === "brand"));

  const stored = report.blockingFindings.filter((finding) => finding.location.startsWith("product/app/dist-next/archive-stored.zip!"));
  assert.ok(stored.some((finding) => finding.kind === "archive-member" && finding.category === "legacy-path"));
  assert.ok(stored.some((finding) => finding.kind === "archive-member" && finding.category === "brand"));
  assert.ok(stored.some((finding) => finding.category === "brand" && finding.kind !== "archive-member"));
  assert.ok(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/dist-next/archive-deflate.zip!") && finding.category === "brand"));
  assert.ok(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/dist-next/bundle.js.gz") && finding.category === "brand"));
  const tarFindings = report.blockingFindings.filter((finding) => finding.location.startsWith("product/app/dist-next/bundle.tar!"));
  assert.ok(tarFindings.some((finding) => finding.kind === "archive-member" && finding.category === "legacy-path"));
  assert.ok(tarFindings.some((finding) => finding.category === "brand"));
  assert.ok(report.blockingFindings.some((finding) => finding.location.startsWith("product/app/dist-next/unsupported.zip!") && finding.kind === "archive-member"));
  assertNoRuleLeak(JSON.stringify(report), rules);
});

test("symlinks pointing at legacy trees block, while broken and cyclic links degrade to partial coverage", (t) => {
  const fixture = createFixture(t);
  const rules = baseRules();
  writeRel(fixture.repo, "product/app/src-next/real.ts", "export const ok = true;\n");
  mkdirSync(join(fixture.repo, "product/app/zzlegacy-src"), { recursive: true });
  mkdirSync(join(fixture.repo, "product/app/src-next"), { recursive: true });
  symlinkSync("../zzlegacy-src", join(fixture.repo, "product/app/src-next/link-legacy"));
  symlinkSync("./real.ts", join(fixture.repo, "product/app/src-next/link-safe"));

  const report = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(report.ok, false);
  assert.ok(report.summary.symlinksScanned >= 2);
  assert.equal(report.summary.brokenSymlinks, 0);
  assert.ok(report.blockingFindings.some((finding) => finding.category === "symlink" && finding.location === "product/app/src-next/link-legacy"));
  assert.equal(report.blockingFindings.some((finding) => finding.location === "product/app/src-next/link-safe"), false);

  const cliRules = baseRules({ requiredCoverage: [{ path: "product/app/src-next/real.ts", kind: "config-file" }] });
  const rulesPath = writeRules(fixture.dir, cliRules);
  symlinkSync("../missing-target", join(fixture.repo, "product/app/src-next/link-broken"));
  const brokenRun = runCli(fixture, ["--rules", rulesPath, "--root", fixture.repo, "--json"]);
  assert.equal(brokenRun.status, 1);
  const brokenReport = JSON.parse(brokenRun.stdout);
  assert.equal(brokenReport.summary.brokenSymlinks, 1);
  assert.ok(brokenReport.summary.partialCoverage >= 1);
  assert.ok(brokenReport.partials.some((entry) => entry.reason === "broken-symlink"));

  const cycleFixture = createFixture(t);
  writeRel(cycleFixture.repo, "product/app/src-next/real.ts", "export const ok = true;\n");
  symlinkSync("cycle-b", join(cycleFixture.repo, "product/app/src-next/cycle-a"));
  symlinkSync("cycle-a", join(cycleFixture.repo, "product/app/src-next/cycle-b"));
  const cycleReport = verifyNextIndependence({ rules, root: cycleFixture.repo });
  assert.equal(cycleReport.ok, false);
  assert.ok(cycleReport.summary.cyclicSymlinks >= 1);
  assert.ok(cycleReport.summary.partialCoverage >= 1);
  assert.ok(cycleReport.partials.some((entry) => entry.reason === "cyclic-symlink"));
});

test("CLI human and JSON output only expose category counts and redacted locations", (t) => {
  const fixture = createFixture(t);
  const rules = baseRules({ requiredCoverage: [{ path: "product/app/src-next", kind: "shipped-resources" }] });
  writeRel(fixture.repo, "product/app/src-next/zzlegacy-frag-entry.ts", [
    'import x from "../zzlegacy-src/x.js";',
    'export const value = "zzbrandalpha";',
    'export const account = "zzlegacy-user@zzold-domain.test";',
  ].join("\n") + "\n");
  writeRel(fixture.repo, ".env", `SECRET=${SECRET_SENTINEL}\nBRAND=zzbrandalpha\n`);
  const rulesPath = writeRules(fixture.dir, rules);

  const human = runCli(fixture, ["--rules", rulesPath, "--root", fixture.repo]);
  assert.equal(human.status, 1);
  assert.equal(human.stderr, "");
  assert.match(human.stdout, /Next independence scan: FAIL/);
  assert.match(human.stdout, /By classification:/);
  assert.match(human.stdout, /By category:/);
  assert.match(human.stdout, /brand: 1 total, 1 blocking, 0 non-blocking/);
  assert.match(human.stdout, /<redacted>/);
  assertNoRuleLeak(human.stdout, rules, [SECRET_SENTINEL]);

  const jsonRun = runCli(fixture, ["--rules", rulesPath, "--root", fixture.repo, "--json"]);
  assert.equal(jsonRun.status, 1);
  assert.equal(jsonRun.stderr, "");
  assertNoRuleLeak(jsonRun.stdout, rules, [SECRET_SENTINEL]);
  const report = JSON.parse(jsonRun.stdout);
  assert.equal(report.ok, false);
  assert.ok(report.summary.blockingFindings >= 3);
  assert.equal(report.categories.brand.total, 1);
  assert.equal(report.categories["legacy-account"].total, 1);
  assert.equal(report.categories["build-input"].total, 1);
  for (const finding of report.blockingFindings) {
    assert.equal(typeof finding.location, "string");
    assert.equal(finding.location.includes("zzlegacy-src"), false);
    assert.equal(finding.location.includes("zzlegacy-frag"), false);
  }
});

test("path-fragment rules with slashes stay segment-bounded and do not match hyphenated siblings", (t) => {
  const fixture = createFixture(t);
  const rules = baseRules({
    legacyDirectories: ["product/app/src", "product/app/dist"],
    legacyDirectoryFragments: ["product/app/src", "product/app/dist"],
    requiredCoverage: [],
  });
  const compiled = compileRules(rules);

  assert.equal(isLegacyPath("product/app/src-next/main.tsx", compiled), false);
  assert.equal(isLegacyPath("product/app/src-tauri/src/lib.rs", compiled), false);
  assert.equal(isLegacyPath("product/app/dist-next/index.html", compiled), false);
  assert.equal(isLegacyPath("product/app/src/main.js", compiled), true);
  assert.equal(isLegacyPath("product/app/dist/index.html", compiled), true);

  writeRel(fixture.repo, "product/app/src-next/ok.ts", 'export const note = "product/app/src-next/ok.ts product/app/src-tauri/src/lib.rs product/app/dist-next/index.html";\n');
  const cleanReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(cleanReport.ok, true);
  assert.equal(cleanReport.summary.blockingFindings, 0);

  writeRel(fixture.repo, "product/app/src-next/bad.ts", 'import legacy from "../src/main.js";\nexport const ref = "product/app/src/main.js";\n');
  const badReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(badReport.ok, false);
  assert.ok(badReport.summary.blockingFindings >= 1);
  assert.ok(badReport.blockingFindings.some((f) => f.location.startsWith("product/app/src-next/bad.ts")));
});

test("CLI accepts OPENLUMIND_INDEPENDENCE_RULES, prefers --rules, and fails closed when missing", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });
  const rulesPath = writeRules(fixture.dir, rules);

  const missing = spawnSync(process.execPath, [SCRIPT, "--phase", "source", "--root", fixture.repo, "--json"], {
    encoding: "utf8",
    env: { ...process.env, OPENLUMIND_INDEPENDENCE_RULES: "" },
  });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /OPENLUMIND_INDEPENDENCE_RULES is required/);

  const emptyCoverage = spawnSync(process.execPath, [SCRIPT, "--root", fixture.repo, "--json"], {
    encoding: "utf8",
    env: { ...process.env, OPENLUMIND_INDEPENDENCE_RULES: rulesPath },
  });
  assert.equal(emptyCoverage.status, 2);
  assert.match(emptyCoverage.stderr, /requiredCoverage must not be empty/);

  const viaEnv = spawnSync(process.execPath, [SCRIPT, "--phase", "source", "--root", fixture.repo, "--json"], {
    encoding: "utf8",
    env: { ...process.env, OPENLUMIND_INDEPENDENCE_RULES: rulesPath },
  });
  assert.equal(viaEnv.status, 0, viaEnv.stderr + viaEnv.stdout);
  assert.equal(JSON.parse(viaEnv.stdout).ok, true);

  const badRulesPath = join(fixture.dir, "missing-rules.json");
  const cliWins = spawnSync(process.execPath, [SCRIPT, "--phase", "source", "--rules", badRulesPath, "--root", fixture.repo], {
    encoding: "utf8",
    env: { ...process.env, OPENLUMIND_INDEPENDENCE_RULES: rulesPath },
  });
  assert.equal(cliWins.status, 2);
});

test("rule sufficiency, integrity digest, sidecar sha256 and cross-cwd resolution fail closed", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });
  const rulesPath = writeRules(fixture.dir, rules);
  const validSha = sha256File(rulesPath);
  const badSha = "0".repeat(64);

  // Insufficient rule sets must fail with exit 2.
  const insufficientSets = [
    { version: 1, patterns: [], legacyDirectories: ["product/app/zzlegacy-src"] },
    { version: 1, patterns: [{ id: "t", category: "brand", match: "token", values: ["zzbrandalpha"] }], legacyDirectories: ["product/app/zzlegacy-src"] },
    { version: 1, patterns: [{ id: "t", category: "brand", match: "token", values: ["zzbrandalpha"] }, { id: "d", category: "domain", match: "domain", values: ["zzold-domain.test"] }], legacyDirectories: ["product/app/zzlegacy-src"] },
    { version: 1, patterns: baseRules().patterns, legacyDirectories: [], legacyDirectoryFragments: [] },
  ];
  for (const [index, bad] of insufficientSets.entries()) {
    const p = join(fixture.dir, `insufficient-${index}.json`);
    writeFileSync(p, JSON.stringify(bad));
    const res = runCli(fixture, ["--phase", "source", "--rules", p, "--root", fixture.repo]);
    assert.equal(res.status, 2, `insufficient rules #${index} must fail`);
    assertNoRuleLeak(res.stderr, baseRules());
  }

  // --require-integrity without digest or sidecar must fail.
  const noDigest = runCli(fixture, ["--phase", "source", "--require-integrity", "--rules", rulesPath, "--root", fixture.repo]);
  assert.equal(noDigest.status, 2);
  assert.match(noDigest.stderr, /integrity digest required/);

  // Explicit --rules-sha256 verified and mismatch rejected.
  const goodExplicit = runCli(fixture, ["--phase", "source", "--require-integrity", "--rules", rulesPath, "--rules-sha256", validSha, "--root", fixture.repo, "--json"]);
  assert.equal(goodExplicit.status, 0, goodExplicit.stderr + goodExplicit.stdout);
  const report = JSON.parse(goodExplicit.stdout);
  assert.equal(report.rulesMeta.sha256, validSha);
  assert.equal(report.rulesMeta.integrityVerified, true);
  assert.equal(report.rulesMeta.integritySource, "explicit");
  assertNoRuleLeak(goodExplicit.stdout, rules);

  const badExplicit = runCli(fixture, ["--phase", "source", "--require-integrity", "--rules", rulesPath, "--rules-sha256", badSha, "--root", fixture.repo]);
  assert.equal(badExplicit.status, 2);
  assert.match(badExplicit.stderr, /sha256 mismatch/);

  const malformedSha = runCli(fixture, ["--phase", "source", "--require-integrity", "--rules", rulesPath, "--rules-sha256", "not-a-sha", "--root", fixture.repo]);
  assert.equal(malformedSha.status, 2);

  // Sidecar <rules>.sha256 works in standard `shasum -a 256` format.
  writeFileSync(`${rulesPath}.sha256`, `${validSha}  rules.json\n`);
  const goodSidecar = runCli(fixture, ["--phase", "source", "--require-integrity", "--rules", rulesPath, "--root", fixture.repo, "--json"]);
  assert.equal(goodSidecar.status, 0, goodSidecar.stderr + goodSidecar.stdout);
  assert.equal(JSON.parse(goodSidecar.stdout).rulesMeta.integritySource, "sidecar");
  // Malformed or mismatched sidecar fails even without --require-integrity.
  writeFileSync(`${rulesPath}.sha256`, `${badSha}  rules.json\n`);
  const badSidecar = runCli(fixture, ["--phase", "source", "--rules", rulesPath, "--root", fixture.repo]);
  assert.equal(badSidecar.status, 2);
  rmSync(`${rulesPath}.sha256`);

  // Same relative rules path resolves consistently via INIT_CWD across cwds,
  // and refuses ambiguity when different files share the same relative path.
  const relRules = "audit-rules/rules.json";
  const initDir = join(fixture.dir, "caller-root");
  const childCwd = join(initDir, "product", "app");
  mkdirSync(join(initDir, "audit-rules"), { recursive: true });
  mkdirSync(childCwd, { recursive: true });
  writeFileSync(join(initDir, relRules), JSON.stringify(rules));
  assert.equal(resolveRulesPath(relRules, { cwd: childCwd, initCwd: initDir }), join(initDir, relRules));

  mkdirSync(join(childCwd, "audit-rules"), { recursive: true });
  writeFileSync(join(childCwd, relRules), JSON.stringify({ ...rules, legacyDirectories: ["product/app/other"] }));
  assert.throws(
    () => resolveRulesPath(relRules, { cwd: childCwd, initCwd: initDir }),
    (error) => error instanceof UsageError && /ambiguous relative rules path/.test(error.message),
  );

  // loadRulesWithMeta exposes metadata and never returns empty rules.
  const loaded = loadRulesWithMeta(rulesPath, { expectedSha256: validSha, requireIntegrity: true, requireSufficient: true });
  assert.equal(loaded.meta.sha256, validSha);
  assert.equal(loaded.meta.patterns, rules.patterns.length);
  assert.ok(SOURCE_REQUIRED_COVERAGE.length >= 10);
  assert.ok(BUNDLE_REQUIRED_COVERAGE.length >= 2);
});

test("phase separation: source ignores future bundle while bundle checks dynamic target, symlinks, freshness and skip bypass", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });
  const rulesPath = writeRules(fixture.dir, rules);

  // Phase=source passes without binaries, extension-next or .app bundle.
  const sourceRun = runCli(fixture, ["--phase", "source", "--rules", rulesPath, "--root", fixture.repo, "--json"]);
  assert.equal(sourceRun.status, 0, sourceRun.stderr + sourceRun.stdout);
  assert.equal(JSON.parse(sourceRun.stdout).phase, "source");

  // Phase=bundle fails when bundle outputs do not exist yet.
  const bundleMissing = runCli(fixture, ["--phase", "bundle", "--rules", rulesPath, "--root", fixture.repo, "--json"]);
  assert.equal(bundleMissing.status, 1);
  assert.ok(JSON.parse(bundleMissing.stdout).missingCoverage.length >= 3);

  // External dynamic target dir outside repo root is fully validated and scanned.
  const externalTarget = join(fixture.dir, "external-target");
  const externalBundle = join(externalTarget, "release", "bundle", "macos", "OpenLumind Next.app");
  const { extDir, bundleDir } = createBundleCoverage(fixture.repo, { bundleDir: externalBundle });
  const okExternal = runCli(fixture, [
    "--phase", "bundle",
    "--rules", rulesPath,
    "--root", fixture.repo,
    "--target-dir", externalTarget,
    "--extension-dir", extDir,
    "--json",
  ]);
  assert.equal(okExternal.status, 0, okExternal.stderr + okExternal.stdout);
  const okReport = JSON.parse(okExternal.stdout);
  const bundleCov = okReport.coverage.find((entry) => entry.kind === "next-bundle-output");
  assert.ok(bundleCov && bundleCov.ok && bundleCov.filesScanned >= 6);

  // Residue planted inside external bundle binary blocks even though it is outside --root.
  writeFileSync(join(bundleDir, "Contents", "MacOS", "lumind-ide"), "#!/bin/sh\n# zzbrandalpha\nexit 0\n");
  chmodSync(join(bundleDir, "Contents", "MacOS", "lumind-ide"), 0o755);
  const dirtyExternal = runCli(fixture, [
    "--phase", "bundle",
    "--rules", rulesPath,
    "--root", fixture.repo,
    "--target-dir", externalTarget,
    "--extension-dir", extDir,
    "--json",
  ]);
  assert.equal(dirtyExternal.status, 1);
  assert.ok(JSON.parse(dirtyExternal.stdout).blockingFindings.some((f) => f.category === "brand" && f.location.startsWith("@bundle/")));
  assertNoRuleLeak(dirtyExternal.stdout, rules);

  // Dynamic target under a SKIP_REL_PREFIXES directory is still scanned and never silently skipped.
  const skipTarget = join(fixture.repo, "product", "app", "target", "next-clean-build");
  const skipBundle = join(skipTarget, "release", "bundle", "macos", "OpenLumind Next.app");
  createBundleCoverage(fixture.repo, { bundleDir: skipBundle, mainPayload: "#!/bin/sh\n# zzbrandalpha\nexit 0\n" });
  const dirtySkip = runCli(fixture, [
    "--phase", "bundle",
    "--rules", rulesPath,
    "--root", fixture.repo,
    "--target-dir", skipTarget,
    "--json",
  ]);
  assert.equal(dirtySkip.status, 1);
  assert.ok(JSON.parse(dirtySkip.stdout).blockingFindings.some((f) => f.category === "brand" && f.location.includes("OpenLumind Next.app")));

  // Symlinked sidecar binary in src-tauri/binaries is scanned for real payload residue.
  const externalSidecar = join(fixture.dir, "real-sidecar");
  writeFileSync(externalSidecar, "#!/bin/sh\n# zzbrandbeta\nexit 0\n");
  chmodSync(externalSidecar, 0o755);
  const sidecarLink = join(fixture.repo, "product/app/src-tauri/binaries/automation-server-aarch64-apple-darwin");
  rmSync(sidecarLink);
  symlinkSync(externalSidecar, sidecarLink);
  const sidecarDirty = runCli(fixture, [
    "--phase", "bundle",
    "--rules", rulesPath,
    "--root", fixture.repo,
    "--target-dir", skipTarget,
    "--json",
  ]);
  assert.equal(sidecarDirty.status, 1);
  assert.ok(JSON.parse(sidecarDirty.stdout).blockingFindings.some((f) => f.location.includes("automation-server-aarch64-apple-darwin")));
});

test("coverage rejects empty dirs, wrong types, hollow placeholders, mismatched bundles and stale outputs", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });

  // Empty dist-next dir fails.
  rmSync(join(fixture.repo, "product/app/dist-next"), { recursive: true, force: true });
  mkdirSync(join(fixture.repo, "product/app/dist-next"), { recursive: true });
  let report = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(report.ok, false);
  assert.ok(report.missingCoverage.some((e) => e.kind === "next-build-output" && e.reason === "empty-dir"));

  // Regular file in place of dist-next fails.
  rmSync(join(fixture.repo, "product/app/dist-next"), { recursive: true, force: true });
  writeRel(fixture.repo, "product/app/dist-next", "not a dir\n");
  report = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.ok(report.missingCoverage.some((e) => e.kind === "next-build-output" && e.reason === "wrong-type"));

  // Symlink in place of dist-next fails even if target is valid.
  const altDist = join(fixture.dir, "alt-dist");
  mkdirSync(join(altDist, "assets"), { recursive: true });
  writeFileSync(join(altDist, "index.html"), "<!doctype html>\n");
  writeFileSync(join(altDist, "assets/main-1.js"), "export const x = 1;\n");
  rmSync(join(fixture.repo, "product/app/dist-next"), { force: true });
  symlinkSync(altDist, join(fixture.repo, "product/app/dist-next"));
  report = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.ok(report.missingCoverage.some((e) => e.kind === "next-build-output" && e.reason === "wrong-type"));

  // Restore real dist-next and verify stale artifact rejection & copy2 manifest tolerance.
  rmSync(join(fixture.repo, "product/app/dist-next"), { force: true });
  writeRel(fixture.repo, "product/app/dist-next/index.html", "<!doctype html><title>OpenLumind</title>\n");
  writeRel(fixture.repo, "product/app/dist-next/assets/main-abc.js", "export const ok = true;\n");
  const { extDir, bundleDir } = createBundleCoverage(fixture.repo);
  const nowSec = Math.floor(Date.now() / 1000);
  const oldDate = new Date((nowSec - 600) * 1000);
  // Old manifest.json mtime (as preserved by shutil.copytree) with fresh background.js must still pass.
  utimesSync(join(extDir, "manifest.json"), oldDate, oldDate);
  utimesSync(join(bundleDir, "Contents/Resources/browser-extension/manifest.json"), oldDate, oldDate);
  report = verifyNextIndependence({ rules, root: fixture.repo, phase: "bundle", minMtimeMs: (nowSec - 60) * 1000 });
  assert.equal(report.ok, true, JSON.stringify(report.missingCoverage));

  // Stale Info.plist fails freshness check.
  utimesSync(join(bundleDir, "Contents/Info.plist"), oldDate, oldDate);
  report = verifyNextIndependence({ rules, root: fixture.repo, phase: "bundle", minMtimeMs: (nowSec - 60) * 1000 });
  assert.equal(report.ok, false);
  assert.ok(report.missingCoverage.some((e) => e.kind === "next-bundle-output" && e.reason === "stale-artifact"));

  // Restore freshness, then mutate bundled extension -> extension-mismatch.
  utimesSync(join(bundleDir, "Contents/Info.plist"), new Date(), new Date());
  writeFileSync(join(bundleDir, "Contents/Resources/browser-extension/background.js"), 'const HOST = "ai.openlumind.next.browser"; // drift\n');
  report = verifyNextIndependence({ rules, root: fixture.repo, phase: "bundle" });
  assert.ok(report.missingCoverage.some((e) => e.kind === "next-bundle-output" && e.reason === "extension-mismatch"));

  // Wrong bundle ID fails.
  writeFileSync(join(bundleDir, "Contents/Resources/browser-extension/background.js"), readFileSync(join(extDir, "background.js")));
  writeFileSync(join(bundleDir, "Contents/Info.plist"), `<plist><dict><key>CFBundleIdentifier</key><string>ai.openlumind</string></dict></plist>`);
  report = verifyNextIndependence({ rules, root: fixture.repo, phase: "bundle" });
  assert.ok(report.missingCoverage.some((e) => e.kind === "next-bundle-output" && e.reason === "invalid-bundle-id"));

  // Missing declared production dependency fails.
  writeRel(fixture.repo, "product/app/package.json", JSON.stringify({ dependencies: { "missing-prod-dep": "1.0.0" } }));
  report = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.ok(report.missingCoverage.some((e) => e.kind === "production-dependencies" && e.reason === "missing-required-entry"));
});

test("build_next_app.sh enforces rules existence, integrity digest and cwd-independent relative paths", { skip: process.platform !== "darwin" }, (t) => {
  const fixture = createFixture(t);
  const scriptsDir = join(fixture.repo, "product/scripts");
  const appDir = join(fixture.repo, "product/app");
  const tauriDir = join(appDir, "src-tauri");
  const binDir = join(tauriDir, "binaries");
  mkdirSync(scriptsDir, { recursive: true });
  mkdirSync(binDir, { recursive: true });
  copyFileSync(join(WORKTREE_ROOT, "product/scripts/build_next_app.sh"), join(scriptsDir, "build_next_app.sh"));
  copyFileSync(join(WORKTREE_ROOT, "product/app/src-tauri/tauri.conf.json"), join(tauriDir, "tauri.conf.json"));
  copyFileSync(join(WORKTREE_ROOT, "product/app/src-tauri/tauri.next.conf.json"), join(tauriDir, "tauri.next.conf.json"));
  for (const name of ["automation-server", "openlumind-brain", "openlumind-browser-host"]) {
    writeExecutableRel(fixture.repo, `product/app/src-tauri/binaries/${name}-aarch64-apple-darwin`);
  }
  const rulesPath = writeRules(fixture.dir, baseRules({ requiredCoverage: [] }));
  const validSha = sha256File(rulesPath);
  const runFromCaller = (env) => spawnSync("bash", [join(scriptsDir, "build_next_app.sh")], {
    cwd: fixture.dir,
    encoding: "utf8",
    env: { ...process.env, HOME: fixture.home, TMPDIR: fixture.tmp, ...env },
  });

  // Missing rules env fails closed before running npm/tauri.
  const noRules = runFromCaller({ OPENLUMIND_INDEPENDENCE_RULES: "" });
  assert.equal(noRules.status, 2);
  assert.match(noRules.stderr + noRules.stdout, /missing required external rules file/);

  // Missing integrity digest fails closed before running npm/tauri.
  const noSha = runFromCaller({ OPENLUMIND_INDEPENDENCE_RULES: "rules.json", OPENLUMIND_INDEPENDENCE_RULES_SHA256: "" });
  assert.equal(noSha.status, 2);
  assert.match(noSha.stderr + noSha.stdout, /missing rules integrity digest/);

  // Wrong digest fails closed even with a relative path from a caller cwd outside product/app.
  const badSha = runFromCaller({ OPENLUMIND_INDEPENDENCE_RULES: "rules.json", OPENLUMIND_INDEPENDENCE_RULES_SHA256: "f".repeat(64) });
  assert.equal(badSha.status, 2);
  assert.match(badSha.stderr + badSha.stdout, /integrity check failed/);

  // Stub npm to confirm build_next_app.sh resolves relative rules & CARGO_TARGET_DIR to absolute paths before cd.
  const stubBin = join(fixture.dir, "stub-bin");
  mkdirSync(stubBin, { recursive: true });
  const envLog = join(fixture.dir, "npm-env.log");
  writeFileSync(join(stubBin, "npm"), `#!/bin/sh\nprintf '%s|%s\\n' "$OPENLUMIND_INDEPENDENCE_RULES" "$OPENLUMIND_INDEPENDENCE_RULES_SHA256" > "${envLog}"\nexit 99\n`);
  chmodSync(join(stubBin, "npm"), 0o755);
  const passedIntoNpm = runFromCaller({
    PATH: `${stubBin}:${process.env.PATH}`,
    OPENLUMIND_INDEPENDENCE_RULES: "rules.json",
    OPENLUMIND_INDEPENDENCE_RULES_SHA256: validSha,
    CARGO_TARGET_DIR: "rel-target",
  });
  assert.equal(passedIntoNpm.status, 99, passedIntoNpm.stdout + passedIntoNpm.stderr);
  const recorded = readFileSync(envLog, "utf8").trim();
  assert.ok(recorded.includes(`${validSha}`), recorded);
  assert.ok(recorded.split("|")[0].endsWith("/rules.json") && recorded.split("|")[0].startsWith("/"), recorded);
});

test("binary string extraction reports truncation partials instead of silently passing", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });

  // Exceed MAX_STRING_BYTES (4 MiB) with printable ASCII + a sentinel at the end:
  // truncation must record binary-string-limit partial and fail ok=false.
  const size = 5 * 1024 * 1024;
  const payload = Buffer.alloc(size, 0x41);
  Buffer.from("\0zzbrandalpha\0", "latin1").copy(payload, size - 16);
  writeBuffer(fixture.repo, "product/app/dist-next/assets/big.bin", payload);
  const report = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(report.ok, false);
  assert.ok(report.partials.some((entry) => entry.reason === "binary-string-limit"));
});

test("binary string scan keeps ASCII and UTF-16LE runs that share the same offset", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });
  // Offset 0 matches UTF-16LE ("z\0z\0...") and offset 0 ASCII? Actually offset 1
  // or parity 0: verify UTF-16LE residue embedded in binary buffer is detected.
  const buf = Buffer.concat([
    Buffer.from("zzbrandalpha", "utf16le"),
    Buffer.from([0x00, 0x00]),
    Buffer.from("abc", "ascii"),
  ]);
  writeBuffer(fixture.repo, "product/app/dist-next/assets/utf16-zero.bin", buf);
  const report = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(report.ok, false);
  assert.ok(report.blockingFindings.some((f) => f.category === "brand" && f.kind === "binary-string"));
});

test("path resolution scopes dependency, lockfile, template, sample and artifact relative paths to their real owners", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({
    legacyDirectories: ["product/app/src", "product/app/dist", "product/release/frontend"],
    legacyDirectoryFragments: [],
    requiredCoverage: [],
  });

  // Dependency-internal relative imports, manifests and sample option strings must stay scoped to their own package.
  writeRel(fixture.repo, "product/app/package.json", JSON.stringify({
    name: "next-fixture",
    dependencies: { "neutral-pkg": "1.0.0", "zz-esc": "1.0.0" },
    devDependencies: { typescript: "6.0.3" },
  }, null, 2));
  writeRel(fixture.repo, "product/app/node_modules/neutral-pkg/package.json", JSON.stringify({
    name: "neutral-pkg",
    main: "dist/index.js",
    module: "./dist/esm.js",
    exports: { ".": "./dist/index.js" },
    bin: { "neutral-pkg": "dist/cli.js" },
  }, null, 2));
  writeRel(fixture.repo, "product/app/node_modules/neutral-pkg/lib/index.js", [
    'import inner from "./src/inner.js";',
    'const util = require("./dist/util.js");',
    'export const out = [inner, util];',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/node_modules/typescript/package.json", JSON.stringify({ name: "typescript" }));
  writeRel(fixture.repo, "product/app/node_modules/typescript/lib/typescript.js", [
    "function generateTSConfig(options) {",
    '  emitOption("rootDir", "./src", "optional");',
    '  emitOption("outDir", "./dist", "optional");',
    "}",
  ].join("\n") + "\n");

  // Same bundled artifact holds both emitted sample options (must pass) and a real legacy escape import (must block).
  writeRel(fixture.repo, "product/app/dist-next/assets/ts.worker-sample.js", [
    "function generateTSConfig() {",
    '  emitOption("rootDir", "./src", "optional");',
    '  emitOption("outDir", "./dist", "optional");',
    "}",
    'import realLegacy from "../../src/real-legacy.js";',
    'export const leaked = realLegacy;',
  ].join("\n") + "\n");

  // Lockfile entries: dependency bin/main resolve inside each package; root package, escape and file: links still block.
  writeRel(fixture.repo, "product/app/package-lock.json", JSON.stringify({
    name: "next-fixture",
    lockfileVersion: 3,
    packages: {
      "": {
        name: "next-fixture",
        bin: { app: "dist/root-cli.js" },
      },
      "node_modules/neutral-pkg": {
        version: "1.0.0",
        bin: { "neutral-pkg": "dist/cjs/src/bin.js" },
      },
      "node_modules/zz-esc": {
        version: "1.0.0",
        bin: { "zz-esc": "../../src/escape-cli.js" },
      },
      "node_modules/zz-link": {
        link: true,
        resolved: "src",
      },
      "node_modules/zz-file": {
        resolved: "file:./dist/pkg.tgz",
      },
    },
  }, null, 2));

  // Real escape from inside a dependency, real symlink from inside a dependency, and real old brand in a dependency must block.
  writeRel(fixture.repo, "product/app/node_modules/zz-esc/package.json", JSON.stringify({ name: "zz-esc" }));
  writeRel(fixture.repo, "product/app/node_modules/zz-esc/lib/escape.js", [
    'import safeLocal from "./src/safe.js";',
    'import badEscape from "../../../src/legacy.js";',
    'export const brand = "zzbrandalpha";',
    'export const out = [safeLocal, badEscape];',
  ].join("\n") + "\n");
  mkdirSync(join(fixture.repo, "product/app/src"), { recursive: true });
  symlinkSync("../../src", join(fixture.repo, "product/app/node_modules/zz-esc/link-legacy"));

  // Next source file with own ./src and ../src relative paths must pass; ../../src, glob, encoding, path.join and repo-relative must block.
  writeRel(fixture.repo, "product/app/tsconfig.next.json", JSON.stringify({
    compilerOptions: { paths: { "@/*": ["./src-next/*"] } },
  }, null, 2));
  writeRel(fixture.repo, "product/app/src-next/sub/local.ts", [
    'import a from "./src/local-a.ts";',
    'import b from "../src/local-b.ts";',
    'import c from "@/src/local-c.ts";',
    'import d from "../../src/real-escape.ts";',
    'const e = import("..%2F..%2Fsrc/encoded.ts");',
    'const f = import.meta.glob(["../../src/**/*.ts"]);',
    'const g = path.join(__dirname, "..", "..", "src", "joined.ts");',
    'const h = "product/app/src/explicit.ts";',
    'export { a, b, c, d, e, f, g, h };',
  ].join("\n") + "\n");

  // Template config & scaffold strings resolve against their own template/crate dirs, not product/app.
  writeRel(fixture.repo, "product/app/src-tauri/templates/demo/tsconfig.json", JSON.stringify({
    compilerOptions: { paths: { "@/*": ["./src/*"] } },
    include: ["src"],
  }, null, 2));
  writeRel(fixture.repo, "product/app/src-tauri/templates/demo/vite.config.ts", [
    'export default { resolve: { alias: { "@": new URL("./src", import.meta.url) } } };',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/src-tauri/src/scaffold.rs", [
    'fn make() -> Vec<&\'static str> { vec!["src/style.css", "dist/app.js"] }',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/src-tauri/src/bad_path.rs", [
    'fn load() { let p = Path::new("..").join("src").join("legacy.js"); let _ = p; }',
  ].join("\n") + "\n");

  // Config-level file reference in app root must still block.
  writeRel(fixture.repo, "product/app/vite.next.config.ts", [
    'export default { build: { outDir: "dist" } };',
  ].join("\n") + "\n");

  // Same file: innocent internal relative path + actual repo-relative legacy path inside dist-next.
  writeRel(fixture.repo, "product/app/dist-next/assets/mixed.js", [
    'const local = "./src/demo";',
    'const bad = "product/app/src/legacy.js";',
    'export { local, bad };',
  ].join("\n") + "\n");

  // Website / sub-project tsconfig and package-lock stay scoped to their own sub-project.
  writeRel(fixture.repo, "product/app/website/tsconfig.json", JSON.stringify({
    compilerOptions: { paths: { "@/*": ["./src/*"] } },
  }, null, 2));

  // Shell scripts that cd to a parent directory must resolve subsequent commands against that new cwd.
  writeRel(fixture.repo, "product/scripts/copy-legacy.sh", [
    'cd "$(dirname "$0")/.."',
    "cp release/frontend/legacy.js app/dist-src/assets/",
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/scripts/deploy-legacy.sh", [
    'cd "$(dirname "$0")/.."',
    "ls dist/assets/main.js",
  ].join("\n") + "\n");

  // Verify full repo path-resolution scoping rules (including standalone scripts and unreferenced deps).
  const repoReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "repo" });
  const locations = repoReport.blockingFindings.map((f) => f.location);

  // False positives that MUST be absent:
  assert.equal(locations.some((loc) => loc.startsWith("product/app/node_modules/neutral-pkg/")), false, JSON.stringify(locations.filter((l) => l.includes("neutral-pkg"))));
  assert.equal(locations.some((loc) => loc.startsWith("product/app/node_modules/typescript/")), false, JSON.stringify(locations.filter((l) => l.includes("typescript"))));
  assert.equal(locations.some((loc) => loc.startsWith("product/app/dist-next/assets/ts.worker-sample.js:2")), false);
  assert.equal(locations.some((loc) => loc.startsWith("product/app/dist-next/assets/ts.worker-sample.js:3")), false);
  assert.equal(locations.some((loc) => loc.startsWith("product/app/dist-next/assets/mixed.js:1")), false);
  assert.equal(locations.some((loc) => loc.startsWith("product/app/src-next/sub/local.ts:1")), false);
  assert.equal(locations.some((loc) => loc.startsWith("product/app/src-next/sub/local.ts:2")), false);
  assert.equal(locations.some((loc) => loc.startsWith("product/app/src-next/sub/local.ts:3")), false);
  assert.equal(locations.some((loc) => loc.startsWith("product/app/node_modules/zz-esc/lib/escape.js:1")), false);
  assert.equal(locations.some((loc) => loc.startsWith("product/app/src-tauri/templates/demo/")), false);
  assert.equal(locations.some((loc) => loc.startsWith("product/app/src-tauri/src/scaffold.rs")), false);
  assert.equal(locations.some((loc) => loc.startsWith("product/app/website/tsconfig.json")), false);
  // Lockfile neutral-pkg entry (line 11) must not block.
  const lockLines = readFileSync(join(fixture.repo, "product/app/package-lock.json"), "utf8").split("\n");
  const neutralLockLine = lockLines.findIndex((l) => l.includes("dist/cjs/src/bin.js")) + 1;
  const rootLockLine = lockLines.findIndex((l) => l.includes("dist/root-cli.js")) + 1;
  const escLockLine = lockLines.findIndex((l) => l.includes("../../src/escape-cli.js")) + 1;
  const linkLockLine = lockLines.findIndex((l) => l.includes('"resolved": "src"')) + 1;
  const fileLockLine = lockLines.findIndex((l) => l.includes("file:./dist/pkg.tgz")) + 1;
  assert.equal(blockingAt(repoReport, "product/app/package-lock.json", neutralLockLine).length, 0, "dependency bin inside package-lock must not block");

  // Real violations that MUST stay blocked in repo mode:
  assert.ok(blockingAt(repoReport, "product/app/dist-next/assets/ts.worker-sample.js", 5).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/dist-next/assets/mixed.js", 2).length >= 1);
  assert.ok(blockingAt(repoReport, "product/app/package-lock.json", rootLockLine).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/package-lock.json", escLockLine).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/package-lock.json", linkLockLine).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/package-lock.json", fileLockLine).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/node_modules/zz-esc/lib/escape.js", 2).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/node_modules/zz-esc/lib/escape.js", 3).some((f) => f.category === "brand"));
  assert.ok(repoReport.blockingFindings.some((f) => f.category === "symlink" && f.location === "product/app/node_modules/zz-esc/link-legacy"));
  assert.ok(blockingAt(repoReport, "product/app/src-next/sub/local.ts", 4).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/src-next/sub/local.ts", 5).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/src-next/sub/local.ts", 6).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/src-next/sub/local.ts", 7).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/src-next/sub/local.ts", 8).length >= 1);
  assert.ok(blockingAt(repoReport, "product/app/src-tauri/src/bad_path.rs", 1).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/vite.next.config.ts", 1).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/scripts/copy-legacy.sh", 2).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(repoReport, "product/app/scripts/deploy-legacy.sh", 2).some((f) => f.category === "build-input"));

  // In source (reachable-inputs) mode, symlink escape inside node_modules and active src-next/vite/lockfile violations still block.
  const sourceReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(sourceReport.scopeMode, "reachable-inputs");
  assert.ok(sourceReport.blockingFindings.some((f) => f.category === "symlink" && f.location === "product/app/node_modules/zz-esc/link-legacy"));
  assert.ok(blockingAt(sourceReport, "product/app/src-next/sub/local.ts", 4).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(sourceReport, "product/app/vite.next.config.ts", 1).some((f) => f.category === "build-input"));
  // Importing zz-esc/lib/escape.js from src-next pulls it into the source closure and blocks its brand & escape import.
  writeRel(fixture.repo, "product/app/src-next/sub/dep-pull.ts", 'import "zz-esc/lib/escape.js";\n');
  const pulledSource = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.ok(blockingAt(pulledSource, "product/app/node_modules/zz-esc/lib/escape.js", 2).some((f) => f.category === "build-input"));
  assert.ok(blockingAt(pulledSource, "product/app/node_modules/zz-esc/lib/escape.js", 3).some((f) => f.category === "brand"));
});

test("pure unreferenced historical archive partials do not block product phases, while repo diagnostics and referenced or shipped archives still block", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });

  // Pure historical non-shipped archive with an unsupported compression method.
  const archiveRel = "design/archive/legacy-patch/old.zip";
  writeBuffer(fixture.repo, archiveRel, createZip([
    { name: "old-entry.txt", data: "historical payload", method: 0, unsupported: true },
  ]));

  // Full repo diagnostic must still surface archive partial as blocking.
  const repoRules = baseRules({
    requiredCoverage: [{ path: "product/app/src-next", kind: "next-source" }],
  });
  const repoReport = verifyNextIndependence({ rules: repoRules, root: fixture.repo, phase: "repo" });
  assert.equal(repoReport.ok, false);
  assert.ok(repoReport.summary.partialCoverage >= 1);
  assert.ok(repoReport.partials.some((entry) => entry.reason === "unsupported-compression"));

  // Product phase (source) must pass when the historical archive is unreferenced and non-shipped;
  // it is not presumed to be a Next product dependency under reachable-inputs mode.
  const sourceClean = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(sourceClean.ok, true, JSON.stringify(sourceClean.partials));
  assert.equal(sourceClean.scopeMode, "reachable-inputs");
  assert.equal(sourceClean.summary.partialCoverage, 0);

  // Referenced by an active Next build script: must become blocking in product phase.
  writeRel(fixture.repo, "product/scripts/build_next_app.sh", "#!/bin/sh\ncp design/archive/legacy-patch/old.zip ./out/\n");
  const refByScript = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(refByScript.ok, false);
  assert.ok(refByScript.summary.partialCoverage >= 1);
  assert.ok(refByScript.partials.some((entry) => entry.path === archiveRel && entry.reason === "unsupported-compression"));
  rmSync(join(fixture.repo, "product/scripts/build_next_app.sh"));

  // Referenced by an active symlink: must become blocking in product phase.
  symlinkSync("../../../design/archive/legacy-patch/old.zip", join(fixture.repo, "product/app/src-next/linked.zip"));
  const refBySymlink = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(refBySymlink.ok, false);
  assert.ok(refBySymlink.summary.partialCoverage >= 1);
  assert.ok(refBySymlink.partials.some((entry) => entry.path === archiveRel && entry.reason === "unsupported-compression"));
  rmSync(join(fixture.repo, "product/app/src-next/linked.zip"));

  // Referenced via enclosing historical directory from Next build script: must become blocking in product phase.
  writeRel(fixture.repo, "product/scripts/build_next_app.sh", "#!/bin/sh\ncp -r design/archive/legacy-patch ./out/\n");
  const refByDir = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(refByDir.ok, false);
  assert.ok(refByDir.summary.partialCoverage >= 1);
  rmSync(join(fixture.repo, "product/scripts/build_next_app.sh"));

  // Same archive explicitly declared in requiredCoverage: must block product phase.
  const requiredArchiveRules = baseRules({ requiredCoverage: [{ path: archiveRel, kind: "build-output" }] });
  const refByCoverage = verifyNextIndependence({ rules: requiredArchiveRules, root: fixture.repo, phase: "source" });
  assert.equal(refByCoverage.ok, false);
  assert.ok(refByCoverage.summary.partialCoverage >= 1);

  // Same archive placed inside shipped resources or build output: must block product phase.
  writeBuffer(fixture.repo, "product/app/dist-next/old.zip", createZip([
    { name: "shipped-entry.txt", data: "shipped payload", method: 0, unsupported: true },
  ]));
  const shipped = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(shipped.ok, false);
  assert.ok(shipped.partials.some((entry) => entry.path === "product/app/dist-next/old.zip" && entry.reason === "unsupported-compression"));
});

test("short path rules respect extension and percent-encoded boundaries without losing real blocks", () => {
  const rules = baseRules({
    patterns: [
      { id: "p-short", category: "legacy-path", match: "path", values: [".zzp", "product/app/src", "product/app/dist", "product/ide", ".old"] },
      { id: "t-short", category: "brand", match: "token", values: ["zzp"] },
    ],
    legacyDirectories: ["product/app/src", "product/app/dist", "product/ide", "website"],
    legacyDirectoryFragments: ["product/app/src", "product/app/dist", "product/ide"],
  });
  const matcher = createMatcher(rules);

  const nonMatches = [
    "product/app/src-next/main.tsx",
    "product/app/src-tauri/src/lib.rs",
    "product/app/src.bak/main.tsx",
    "product/app/src%2Dnext/main.tsx",
    "product/app/dist-next/index.html",
    "product/app/dist.bak/index.html",
    "product/ide-next/index.html",
    "product/ide.config.ts",
    "docs/.old.bak",
    "docs/app.zzpx",
    "award-winning website design",
    "visit our website today",
  ];
  for (const sample of nonMatches) {
    assert.equal(matcher.hasMatch(sample), false, `false match on ${sample}`);
    assert.equal(matcher.legacyFragmentMatches(sample).length, 0, `false legacy fragment on ${sample}`);
  }

  const realMatches = [
    "product/app/src/main.js",
    "product/app/src",
    "product/app/dist/index.html",
    "product/ide/main.js",
    "product/app/src%2Findex.ts",
    "a/.old/b",
    ".old",
    "~/.zzp/config.json",
    "file.zzp",
    "../website/index.html",
    "website/app.js",
    "website",
  ];
  for (const sample of realMatches) {
    assert.equal(matcher.hasMatch(sample) || matcher.legacyFragmentMatches(sample).length > 0, true, `missed real match on ${sample}`);
  }
});

test("config-file coverage typing, phase-aware resources and referenced frozen paths", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  writeRel(fixture.repo, "product/local_brain_gateway/next_resources/NOTICE.md", "MIT\n");
  writeRel(fixture.repo, "product/local_brain_gateway/legacy_resources/old.txt", "zzbrandalpha\n");
  writeRel(fixture.repo, "product/server/knowledge/cloud_manifest.json", '{"brand":"zzbrandalpha"}\n');
  writeRel(fixture.repo, "product/app/scripts/config-input.json", '{"ok":true}\n');
  writeRel(fixture.repo, "product/app/scripts/empty.json", "");

  const rules = baseRules({
    legacyDirectories: [
      "product/app/zzlegacy-src",
      "product/local_brain_gateway/legacy_resources",
      "product/server/knowledge",
      "website",
    ],
    requiredCoverage: [],
  });

  // next_resources is active in all phases; legacy_resources/knowledge stay blocking in repo
  // and become frozen-legacy in source/bundle only when listed in legacyDirectories.
  assert.equal(classifyPath("product/local_brain_gateway/next_resources/NOTICE.md", { root: fixture.repo, compiled: compileRules(rules), phase: "source" }).blocking, true);
  assert.equal(classifyPath("product/local_brain_gateway/next_resources/NOTICE.md", { root: fixture.repo, compiled: compileRules(rules), phase: "repo" }).blocking, true);
  assert.equal(classifyPath("product/server/knowledge/cloud_manifest.json", { root: fixture.repo, compiled: compileRules(rules), phase: "repo" }).blocking, true);
  assert.equal(classifyPath("product/server/knowledge/cloud_manifest.json", { root: fixture.repo, compiled: compileRules(rules), phase: "source" }).blocking, false);
  assert.equal(classifyPath("product/local_brain_gateway/legacy_resources/old.txt", { root: fixture.repo, compiled: compileRules(rules), phase: "source" }).blocking, false);

  // Regular file annotated as config-file passes; mistyped as directory/empty/dir-as-config fails.
  const okFileRules = { ...rules, requiredCoverage: [{ path: "product/app/scripts/config-input.json", kind: "config-file" }] };
  assert.equal(verifyNextIndependence({ rules: okFileRules, root: fixture.repo, phase: "source" }).ok, true);

  const wrongTypeRules = { ...rules, requiredCoverage: [{ path: "product/app/scripts/config-input.json", kind: "build-output" }] };
  const wrongTypeReport = verifyNextIndependence({ rules: wrongTypeRules, root: fixture.repo, phase: "source" });
  assert.equal(wrongTypeReport.ok, false);
  assert.ok(wrongTypeReport.missingCoverage.some((e) => e.reason === "wrong-type"));

  const emptyFileRules = { ...rules, requiredCoverage: [{ path: "product/app/scripts/empty.json", kind: "config-file" }] };
  const emptyFileReport = verifyNextIndependence({ rules: emptyFileRules, root: fixture.repo, phase: "source" });
  assert.equal(emptyFileReport.ok, false);
  assert.ok(emptyFileReport.missingCoverage.some((e) => e.reason === "empty-file"));

  const dirAsConfigRules = { ...rules, requiredCoverage: [{ path: "product/app/scripts", kind: "config-file" }] };
  const dirAsConfigReport = verifyNextIndependence({ rules: dirAsConfigRules, root: fixture.repo, phase: "source" });
  assert.equal(dirAsConfigReport.ok, false);
  assert.ok(dirAsConfigReport.missingCoverage.some((e) => e.reason === "wrong-type"));

  // Next source mentioning prose "website" stays clean; importing ../website/app.js blocks and records closure.
  writeRel(fixture.repo, "product/app/src-next/prose.ts", 'export const label = "award-winning website design";\n');
  assert.equal(verifyNextIndependence({ rules: okFileRules, root: fixture.repo, phase: "source" }).ok, true);

  writeRel(fixture.repo, "website/app.js", "export const site = true;\n");
  writeRel(fixture.repo, "product/app/src-next/bad-site.ts", 'import x from "../../../website/app.js";\nexport { x };\n');
  const siteReport = verifyNextIndependence({ rules: okFileRules, root: fixture.repo, phase: "source" });
  assert.equal(siteReport.ok, false);
  assert.ok(siteReport.blockingFindings.some((f) => f.category === "build-input" && f.location.startsWith("product/app/src-next/bad-site.ts")));
  assert.ok(siteReport.referencedFrozenPaths.includes("<redacted>/app.js"), JSON.stringify(siteReport.referencedFrozenPaths));

  // Intentional injection inside next_resources must block even in phase=source.
  rmSync(join(fixture.repo, "product/app/src-next/bad-site.ts"));
  writeRel(fixture.repo, "product/local_brain_gateway/next_resources/injected.txt", "zzbrandalpha\n");
  const injectedReport = verifyNextIndependence({ rules: okFileRules, root: fixture.repo, phase: "source" });
  assert.equal(injectedReport.ok, false);
  assert.ok(injectedReport.blockingFindings.some((f) => f.category === "brand" && f.location.includes("next_resources/injected.txt")));
});

test("tool dirs, self rules path, --dist-dir and --deps-dir avoid recursive self-scans without hiding required coverage", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });

  // Place rules + log inside repo under a custom tool dir.
  const toolDirRel = "product/app/target/custom-audit-tool";
  const toolRulesAbs = writeRel(fixture.repo, `${toolDirRel}/rules.json`, JSON.stringify(rules, null, 2));
  writeRel(fixture.repo, `${toolDirRel}/scan.log`, "zzbrandalpha\n");
  writeRel(fixture.repo, `${toolDirRel}.sha256`, "unused\n");

  // Running in repo mode with --rules inside repo and --tool-dir skips the tool scratch cleanly and reports skippedToolEntries.
  const repoToolRules = { ...rules, requiredCoverage: [{ path: "product/app/src-next", kind: "next-source" }] };
  const repoToolRulesAbs = writeRel(fixture.repo, `${toolDirRel}/rules-repo.json`, JSON.stringify(repoToolRules, null, 2));
  const cleanRepoRun = runCli(fixture, [
    "--phase", "repo",
    "--rules", repoToolRulesAbs,
    "--tool-dir", join(fixture.repo, toolDirRel),
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(cleanRepoRun.status, 0, cleanRepoRun.stderr + cleanRepoRun.stdout);
  const cleanRepoReport = JSON.parse(cleanRepoRun.stdout);
  assert.ok(cleanRepoReport.summary.skippedToolEntries >= 1);
  assert.ok(cleanRepoReport.summary.scopeBreakdown.nextInputs >= 1);

  // Running in source mode passes and does not presume tool scratch is a product input.
  const cleanRun = runCli(fixture, [
    "--phase", "source",
    "--rules", toolRulesAbs,
    "--tool-dir", join(fixture.repo, toolDirRel),
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(cleanRun.status, 0, cleanRun.stderr + cleanRun.stdout);
  const cleanReport = JSON.parse(cleanRun.stdout);
  assert.equal(cleanReport.scopeMode, "reachable-inputs");
  assert.ok(cleanReport.summary.scopeBreakdown.nextInputs >= 1);

  // Passing --tool-dir for a requiredCoverage directory (src-next) MUST NOT hide it.
  writeRel(fixture.repo, "product/app/src-next/hidden-attempt.ts", 'export const x = "zzbrandalpha";\n');
  const blockedAttempt = runCli(fixture, [
    "--phase", "source",
    "--rules", toolRulesAbs,
    "--tool-dir", join(fixture.repo, "product/app/src-next"),
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(blockedAttempt.status, 1);
  assert.ok(JSON.parse(blockedAttempt.stdout).blockingFindings.some((f) => f.location.includes("hidden-attempt.ts")));
  rmSync(join(fixture.repo, "product/app/src-next/hidden-attempt.ts"));

  // --dist-dir inside skipped next-clean-build/run-X scans ONLY dist-next, never sibling run-Y/dirty.log.
  const runXDist = join(fixture.repo, "product/app/target/next-clean-build/run-x/workspace/product/app/dist-next");
  writeRel(fixture.repo, "product/app/target/next-clean-build/run-x/workspace/product/app/dist-next/index.html", "<!doctype html><title>OpenLumind</title>\n");
  writeRel(fixture.repo, "product/app/target/next-clean-build/run-x/workspace/product/app/dist-next/assets/main-clean.js", "export const ok = true;\n");
  writeRel(fixture.repo, "product/app/target/next-clean-build/run-y/dirty.log", "zzbrandalpha\n");
  rmSync(join(fixture.repo, "product/app/dist-next"), { recursive: true, force: true });

  const distOverride = runCli(fixture, [
    "--phase", "source",
    "--rules", toolRulesAbs,
    "--tool-dir", join(fixture.repo, toolDirRel),
    "--dist-dir", runXDist,
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(distOverride.status, 0, distOverride.stderr + distOverride.stdout);
  const distOverrideReport = JSON.parse(distOverride.stdout);
  const distCov = distOverrideReport.coverage.find((entry) => entry.kind === "next-build-output");
  assert.equal(distCov?.filesScanned, 2, JSON.stringify(distCov));

  // External --deps-dir validates against root/product/app/package.json:
  // unreferenced bad.js is counted in unreachedDependencyFiles in source mode,
  // while importing it from src-next or scanning in repo mode blocks immediately.
  const extDeps = join(fixture.dir, "external-node-modules");
  writeFileSync(join(fixture.repo, "product/app/package.json"), JSON.stringify({ dependencies: { "neutral-pkg": "1.0.0" } }));
  mkdirSync(join(extDeps, "neutral-pkg"), { recursive: true });
  writeFileSync(join(extDeps, "neutral-pkg/index.js"), "export const ok = true;\n");
  rmSync(join(fixture.repo, "product/app/node_modules"), { recursive: true, force: true });
  const extDepsClean = runCli(fixture, [
    "--phase", "source",
    "--rules", toolRulesAbs,
    "--tool-dir", join(fixture.repo, toolDirRel),
    "--dist-dir", runXDist,
    "--deps-dir", extDeps,
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(extDepsClean.status, 0, extDepsClean.stderr + extDepsClean.stdout);

  writeFileSync(join(extDeps, "neutral-pkg/bad.js"), 'export const bad = "zzbrandalpha";\n');
  const extDepsUnreached = runCli(fixture, [
    "--phase", "source",
    "--rules", toolRulesAbs,
    "--tool-dir", join(fixture.repo, toolDirRel),
    "--dist-dir", runXDist,
    "--deps-dir", extDeps,
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(extDepsUnreached.status, 0, extDepsUnreached.stderr + extDepsUnreached.stdout);
  assert.ok(JSON.parse(extDepsUnreached.stdout).reachability.unreachedDependencyFiles >= 1);

  writeRel(fixture.repo, "product/app/src-next/use-bad-dep.ts", 'import "neutral-pkg/bad.js";\n');
  const extDepsDirty = runCli(fixture, [
    "--phase", "source",
    "--rules", toolRulesAbs,
    "--tool-dir", join(fixture.repo, toolDirRel),
    "--dist-dir", runXDist,
    "--deps-dir", extDeps,
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(extDepsDirty.status, 1);
  assert.ok(JSON.parse(extDepsDirty.stdout).blockingFindings.some((f) => f.category === "brand" && f.location.startsWith("@deps/node_modules/")));

  const extDepsRepo = runCli(fixture, [
    "--phase", "repo",
    "--rules", repoToolRulesAbs,
    "--tool-dir", join(fixture.repo, toolDirRel),
    "--deps-dir", extDeps,
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(extDepsRepo.status, 1);
  assert.ok(JSON.parse(extDepsRepo.stdout).blockingFindings.some((f) => f.category === "brand" && f.location.startsWith("@deps/node_modules/")));
});

test("guard denylist declarations are distinguished from real loads of the exact same path", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({
    legacyDirectories: ["product/app/zzlegacy-src", "product/local_brain_gateway/legacy_resources"],
    legacyDirectoryFragments: ["legacy_resources", "zzlegacy-frag"],
    requiredCoverage: [],
  });

  // Positive: denylist constant inside frozen_entry_next.py is separated as guard-denylist (non-blocking).
  writeRel(fixture.repo, "product/local_brain_gateway/frozen_entry_next.py", [
    "FORBIDDEN_PREFIXES = (",
    '    "legacy_resources/",',
    ")",
  ].join("\n") + "\n");
  const cleanReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(cleanReport.ok, true, JSON.stringify(cleanReport.blockingFindings));
  assert.ok(cleanReport.reachability.guardDenylistCount >= 1);
  assert.equal(cleanReport.classifications["guard-denylist"] >= 1, true);

  // Negative: actually loading that exact same path in the exact same file MUST block.
  writeRel(fixture.repo, "product/local_brain_gateway/frozen_entry_next.py", [
    "FORBIDDEN_PREFIXES = (",
    '    "legacy_resources/",',
    ")",
    'def leak(root): return open(root / "legacy_resources/secret.txt").read()',
  ].join("\n") + "\n");
  const leakReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(leakReport.ok, false);
  assert.ok(leakReport.blockingFindings.some((f) => f.location.startsWith("product/local_brain_gateway/frozen_entry_next.py:4")));
  // Full repo mode keeps even the denylist line visible as blocking diagnostic.
  const repoReport = verifyNextIndependence({
    rules: { ...rules, requiredCoverage: [{ path: "product/app/src-next", kind: "next-source" }] },
    root: fixture.repo,
    phase: "repo",
  });
  assert.equal(repoReport.ok, false);
  assert.ok(repoReport.blockingFindings.some((f) => f.location.startsWith("product/local_brain_gateway/frozen_entry_next.py:2")));
});

test("unshipped historical resources block when introduced by dynamic import, build script, Rust include_str!, symlink, or archive", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });
  writeRel(fixture.repo, "design/archive/legacy-asset.js", 'export const leaked = "zzbrandalpha";\n');

  // Unreferenced historical file does not fail source phase.
  assert.equal(verifyNextIndependence({ rules, root: fixture.repo, phase: "source" }).ok, true);

  // 1. Dynamic import into historical file blocks and pulls target's brand finding.
  writeRel(fixture.repo, "product/app/src-next/dyn.ts", 'export const load = () => import("../../../design/archive/legacy-asset.js");\n');
  const dynReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(dynReport.ok, false);
  assert.ok(dynReport.blockingFindings.some((f) => f.location.includes("design/archive/legacy-asset.js")));
  rmSync(join(fixture.repo, "product/app/src-next/dyn.ts"));

  // 2. Build script copying historical file blocks.
  writeRel(fixture.repo, "product/scripts/build_next_app.sh", "#!/bin/sh\ncp design/archive/legacy-asset.js product/app/dist-next/\n");
  const scriptReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(scriptReport.ok, false);
  assert.ok(scriptReport.blockingFindings.some((f) => f.location.includes("design/archive/legacy-asset.js")));
  rmSync(join(fixture.repo, "product/scripts/build_next_app.sh"));

  // 3. Rust include_str! pulling a frozen file blocks as build-input/rust-include AND scans the embedded file.
  writeRel(fixture.repo, "product/app/zzlegacy-src/embedded.js", 'const marker = "zzbrandbeta";\n');
  writeRel(fixture.repo, "product/app/src-tauri/src/embed.rs", 'const DATA: &str = include_str!("../../zzlegacy-src/embedded.js");\n');
  const rustReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(rustReport.ok, false);
  assert.ok(rustReport.blockingFindings.some((f) => f.kind === "rust-include" && f.location === "product/app/src-tauri/src/embed.rs:1"));
  assert.ok(rustReport.blockingFindings.some((f) => f.category === "brand" && f.location.endsWith("embedded.js:1")));
  rmSync(join(fixture.repo, "product/app/src-tauri/src/embed.rs"));

  // 4. Symlink into historical file blocks.
  symlinkSync("../../../design/archive/legacy-asset.js", join(fixture.repo, "product/app/src-next/asset-link.js"));
  const symReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(symReport.ok, false);
  assert.ok(symReport.blockingFindings.some((f) => f.location.includes("design/archive/legacy-asset.js")));
  rmSync(join(fixture.repo, "product/app/src-next/asset-link.js"));

  // 5. Archive containing prohibited marker inside dist-next blocks.
  writeBuffer(fixture.repo, "product/app/dist-next/packed.zip", createZip([
    { name: "hidden/legacy-asset.js", data: "zzbrandalpha", method: 8 },
  ]));
  const zipReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(zipReport.ok, false);
  assert.ok(zipReport.blockingFindings.some((f) => f.location.includes("packed.zip!hidden/legacy-asset.js")));
});

test("non-Next npm scripts and disabled optional Cargo path deps are separated until activated", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ legacyDirectories: ["product/app/zzlegacy-src", "website"], requiredCoverage: [] });

  // Non-Next npm script & disabled optional Cargo dep stay excluded in source mode.
  writeRel(fixture.repo, "product/app/package.json", JSON.stringify({
    dependencies: { "neutral-pkg": "1.0.0" },
    scripts: {
      "build:next": "vite build --config vite.next.config.ts",
      "build:web": "vite build --outDir website/public/app",
    },
  }, null, 2));
  writeRel(fixture.repo, "product/app/src-tauri/Cargo.toml", [
    "[dependencies]",
    'legacy-opt = { path = "../zzlegacy-src/compat", optional = true }',
    "[features]",
    'default = ["gui"]',
    'gui = []',
    'legacy-opt-feat = ["dep:legacy-opt"]',
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/app/zzlegacy-src/compat/lib.rs", 'pub const X: &str = "zzbrandalpha";\n');

  const excludedReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(excludedReport.ok, true, JSON.stringify(excludedReport.blockingFindings));
  assert.ok(excludedReport.reachability.excludedNonNextScripts.some((s) => s.name === "build:web"));
  assert.ok(excludedReport.reachability.optionalDisabledDeps.some((d) => d.name === "legacy-opt"));

  // Invoking the non-Next script from build:next MUST pull it back in and block.
  writeRel(fixture.repo, "product/app/package.json", JSON.stringify({
    dependencies: { "neutral-pkg": "1.0.0" },
    scripts: {
      "build:next": "npm run build:web",
      "build:web": "vite build --outDir website/public/app",
    },
  }, null, 2));
  const invokedReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(invokedReport.ok, false);
  assert.ok(invokedReport.blockingFindings.some((f) => f.location.startsWith("product/app/package.json:")));

  // Restore package.json, then enable the optional Cargo feature via build_next_app.sh -> MUST block.
  writeRel(fixture.repo, "product/app/package.json", JSON.stringify({
    dependencies: { "neutral-pkg": "1.0.0" },
    scripts: { "build:next": "vite build --config vite.next.config.ts" },
  }, null, 2));
  writeRel(fixture.repo, "product/scripts/build_next_app.sh", "#!/bin/sh\ncargo build --features legacy-opt-feat\n");
  const enabledReport = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(enabledReport.ok, false);
  assert.ok(enabledReport.blockingFindings.some((f) => f.location.includes("compat/lib.rs")));
});

test("Python import closure follows indented imports while module docstrings do not pull unrelated scripts", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });

  writeRel(fixture.repo, "product/scripts/install_app.sh", "#!/bin/sh\necho zzbrandalpha\n");
  writeRel(fixture.repo, "product/local_brain_gateway/frozen_entry_next.py", [
    '"""Docstring mentions install_app.sh only as a boundary note."""',
    "def main():",
    "    import gateway",
    "",
    "    gateway.serve()",
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/local_brain_gateway/gateway.py", [
    "import brain",
    "def serve(): return brain.TAG",
  ].join("\n") + "\n");
  writeRel(fixture.repo, "product/local_brain_gateway/brain.py", 'TAG = "zzbrandalpha"\n');

  const report = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(report.ok, false);
  // Real transitive Python import chain MUST be reached and blocked.
  assert.ok(report.blockingFindings.some((f) => f.location === "product/local_brain_gateway/brain.py:1" && f.category === "brand"));
  // Docstring reference MUST NOT pull unrelated release script into source closure.
  assert.equal(report.blockingFindings.some((f) => f.location.startsWith("product/scripts/install_app.sh")), false);
});

test("exactExemptions match only exact path, line, category, lineSha256 and fileSha256 (fail-closed)", (t) => {
  const sha256Hex = (input) => createHash("sha256").update(input).digest("hex");
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);

  const skillRel = "product/local_brain_gateway/bundled_skills/sample-skill/SKILL.md";
  const line1 = "# Sample Skill";
  const line2 = "Reference author zzbrandalpha in prose.";
  const skillText = `${line1}\n${line2}\n`;
  writeRel(fixture.repo, skillRel, skillText);

  const skillFileSha = sha256Hex(Buffer.from(skillText, "utf8"));
  const skillLineSha = sha256Hex(Buffer.from(line2, "utf8"));

  const validExemption = {
    path: skillRel,
    line: 2,
    category: "brand",
    lineSha256: skillLineSha,
    fileSha256: skillFileSha,
    reason: "approved third-party book author citation",
  };

  // 1. Exact match passes with blocking=0 and exempted=1 (raw value never leaked).
  const okRules = baseRules({ requiredCoverage: [], exactExemptions: [validExemption] });
  const okReport = verifyNextIndependence({ rules: okRules, root: fixture.repo, phase: "source" });
  assert.equal(okReport.ok, true);
  assert.equal(okReport.summary.blockingFindings, 0);
  assert.equal(okReport.summary.exemptedFindings, 1);
  assert.equal(okReport.exemptedFindings[0].location, `${skillRel}:2`);
  assert.equal(okReport.exemptedFindings[0].category, "brand");
  const okHuman = formatHumanReport(okReport);
  assert.match(okHuman, /1 exempted/);
  assert.equal(okHuman.includes("zzbrandalpha"), false);
  assert.equal(JSON.stringify(okReport).includes("zzbrandalpha"), false);

  // 2. Changing the exempted line invalidates the exemption and blocks again.
  writeRel(fixture.repo, skillRel, `${line1}\nReference author zzbrandalpha edited.\n`);
  const modifiedLineReport = verifyNextIndependence({ rules: okRules, root: fixture.repo, phase: "source" });
  assert.equal(modifiedLineReport.ok, false);
  assert.equal(modifiedLineReport.summary.blockingFindings, 1);
  assert.equal(modifiedLineReport.summary.exemptedFindings, 0);

  // 3. Changing another line (fileSha256 mismatch) invalidates the exemption even if target line matches.
  writeRel(fixture.repo, skillRel, `${line1} changed\n${line2}\n`);
  const modifiedFileReport = verifyNextIndependence({ rules: okRules, root: fixture.repo, phase: "source" });
  assert.equal(modifiedFileReport.ok, false);
  assert.equal(modifiedFileReport.summary.blockingFindings, 1);
  assert.equal(modifiedFileReport.summary.exemptedFindings, 0);

  // 4. Shifting the line number invalidates the exemption.
  writeRel(fixture.repo, skillRel, `${line1}\n\n${line2}\n`);
  const shiftedLineReport = verifyNextIndependence({ rules: okRules, root: fixture.repo, phase: "source" });
  assert.equal(shiftedLineReport.ok, false);
  assert.equal(shiftedLineReport.summary.blockingFindings, 1);
  assert.equal(shiftedLineReport.summary.exemptedFindings, 0);

  // 5. Same content at a different path is NOT exempted.
  writeRel(fixture.repo, skillRel, skillText);
  const otherRel = "product/local_brain_gateway/bundled_skills/other-skill/SKILL.md";
  writeRel(fixture.repo, otherRel, skillText);
  const otherPathReport = verifyNextIndependence({ rules: okRules, root: fixture.repo, phase: "source" });
  assert.equal(otherPathReport.ok, false);
  assert.equal(otherPathReport.summary.blockingFindings, 1);
  assert.equal(otherPathReport.summary.exemptedFindings, 1);
  assert.ok(otherPathReport.blockingFindings.some((f) => f.location === `${otherRel}:2`));

  // 6. Wrong category does NOT exempt the hit.
  const wrongCategoryReport = verifyNextIndependence({
    rules: baseRules({ requiredCoverage: [], exactExemptions: [{ ...validExemption, category: "legacy-domain" }] }),
    root: fixture.repo,
    phase: "source",
  });
  assert.equal(wrongCategoryReport.ok, false);
  assert.ok(wrongCategoryReport.blockingFindings.some((f) => f.location === `${skillRel}:2`));
  assert.equal(wrongCategoryReport.summary.exemptedFindings, 0);
});

test("validateRules rejects invalid exactExemptions entries with RulesError (rc=2 via CLI)", (t) => {
  const validSha = "a".repeat(64);
  const base = {
    path: "product/local_brain_gateway/bundled_skills/sample/SKILL.md",
    line: 22,
    category: "brand",
    lineSha256: validSha,
    fileSha256: validSha,
    reason: "third-party citation",
  };
  const badEntries = [
    { ...base, path: "product/local_brain_gateway/bundled_skills/*/SKILL.md" },
    { ...base, path: "../outside.md" },
    { ...base, path: "/abs/path.md" },
    { ...base, line: 0 },
    { ...base, line: 1.5 },
    { ...base, category: "" },
    { ...base, lineSha256: undefined },
    { ...base, fileSha256: undefined },
    { ...base, lineSha256: "not-a-sha" },
    { ...base, fileSha256: `${validSha} extra` },
    { ...base, reason: "   " },
    { ...base, extraField: true },
  ];
  for (const entry of badEntries) {
    assert.throws(
      () => validateRules(baseRules({ exactExemptions: [entry] })),
      RulesError,
    );
  }
  assert.throws(
    () => validateRules(baseRules({ exactExemptions: [base, { ...base }] })),
    RulesError,
  );
  // CLI returns exit code 2 when exactExemptions is missing sha256.
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const badRulesPath = join(fixture.dir, "bad-rules.json");
  writeFileSync(badRulesPath, JSON.stringify(baseRules({
    exactExemptions: [{ path: base.path, line: base.line, category: base.category, reason: base.reason }],
  })), "utf8");
  const cli = runCli(fixture, ["--phase", "source", "--root", fixture.repo, "--rules", badRulesPath]);
  assert.equal(cli.status, 2);
});

function buildSyntheticMachO64({ payloadByte = 0x90, linkeditFileOff = 0x100, sigBytes = Buffer.alloc(0x100, 0xaa), vmSizePad = 0x100n, linkeditFileOffOverride = null, trailing = Buffer.alloc(0) } = {}) {
  const headerSize = 32;
  const linkeditCmdSize = 72;
  const sigCmdSize = 16;
  const sizeofcmds = linkeditCmdSize + sigCmdSize;
  const dataOff = Math.max(linkeditFileOff, headerSize + sizeofcmds);
  const sigSize = sigBytes.length;
  const totalBeforeTrailing = dataOff + sigSize;
  const linkeditFileSize = BigInt(totalBeforeTrailing - linkeditFileOff);
  const linkeditVmSize = ((linkeditFileSize + vmSizePad + 0xfffn) / 0x1000n) * 0x1000n;

  const buf = Buffer.alloc(totalBeforeTrailing + trailing.length, payloadByte);
  // mach_header_64 (LE)
  buf.writeUInt32LE(0xfeedfacf, 0); // MH_MAGIC_64
  buf.writeUInt32LE(0x0100000c, 4); // CPU_TYPE_ARM64
  buf.writeUInt32LE(0, 8);
  buf.writeUInt32LE(2, 12); // MH_EXECUTE
  buf.writeUInt32LE(2, 16); // ncmds
  buf.writeUInt32LE(sizeofcmds, 20);
  buf.writeUInt32LE(0, 24);
  buf.writeUInt32LE(0, 28);

  // LC_SEGMENT_64 (__LINKEDIT)
  let off = headerSize;
  buf.writeUInt32LE(0x19, off); // LC_SEGMENT_64
  buf.writeUInt32LE(linkeditCmdSize, off + 4);
  buf.fill(0, off + 8, off + 24);
  buf.write("__LINKEDIT", off + 8, "latin1");
  buf.writeBigUInt64LE(0x100000000n, off + 24); // vmaddr
  buf.writeBigUInt64LE(linkeditVmSize, off + 32); // vmsize
  buf.writeBigUInt64LE(BigInt(linkeditFileOffOverride ?? linkeditFileOff), off + 40); // fileoff
  buf.writeBigUInt64LE(linkeditFileSize, off + 48); // filesize
  buf.writeUInt32LE(1, off + 56);
  buf.writeUInt32LE(1, off + 60);
  buf.writeUInt32LE(0, off + 64);
  buf.writeUInt32LE(0, off + 68);

  // LC_CODE_SIGNATURE
  off += linkeditCmdSize;
  buf.writeUInt32LE(0x1d, off); // LC_CODE_SIGNATURE
  buf.writeUInt32LE(sigCmdSize, off + 4);
  buf.writeUInt32LE(dataOff, off + 8);
  buf.writeUInt32LE(sigSize, off + 12);

  sigBytes.copy(buf, dataOff);
  if (trailing.length > 0) trailing.copy(buf, totalBeforeTrailing);
  return buf;
}

test("external --deps-dir resolves devDependencies from package.json and still blocks prod/unknown deps", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const rules = baseRules({ requiredCoverage: [] });
  const rulesPath = writeRules(fixture.dir, rules);
  rmSync(join(fixture.repo, "product/app/node_modules"), { recursive: true, force: true });

  const extDeps = join(fixture.dir, "deps-cache", "node_modules");
  mkdirSync(join(extDeps, "zz-vite"), { recursive: true });
  mkdirSync(join(extDeps, "neutral-pkg"), { recursive: true });
  writeFileSync(join(extDeps, "neutral-pkg/index.js"), "export const ok = true;\n");
  // devDependency with a brand match must classify as dev-dependency (non-blocking).
  writeFileSync(join(extDeps, "zz-vite/index.js"), 'export const dev = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/package.json", JSON.stringify({
    dependencies: { "neutral-pkg": "1.0.0" },
    devDependencies: { "zz-vite": "1.0.0" },
  }));
  writeRel(fixture.repo, "product/app/src-next/dev-ref.ts", 'import "zz-vite";\n');

  const devOk = runCli(fixture, [
    "--phase", "source",
    "--rules", rulesPath,
    "--deps-dir", extDeps,
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(devOk.status, 0, devOk.stderr + devOk.stdout);
  const devReport = JSON.parse(devOk.stdout);
  assert.equal(devReport.summary.blockingFindings, 0);
  assert.equal(devReport.classifications["dev-dependency"] >= 1, true);

  // Promoting zz-vite to dev:false in package-lock.json must fail closed as production-dependency.
  writeRel(fixture.repo, "product/app/package-lock.json", JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "node_modules/zz-vite": { version: "1.0.0", dev: false },
    },
  }));
  const lockPromoted = runCli(fixture, [
    "--phase", "source",
    "--rules", rulesPath,
    "--deps-dir", extDeps,
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(lockPromoted.status, 1, lockPromoted.stderr + lockPromoted.stdout);
  assert.ok(JSON.parse(lockPromoted.stdout).blockingFindings.some(
    (f) => f.classification === "production-dependency" && f.location.startsWith("@deps/node_modules/zz-vite/"),
  ));
  rmSync(join(fixture.repo, "product/app/package-lock.json"), { force: true });

  // Production dependency with a brand match must STILL block.
  writeFileSync(join(extDeps, "neutral-pkg/index.js"), 'export const prod = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/src-next/prod-ref.ts", 'import "neutral-pkg";\n');
  const prodFail = runCli(fixture, [
    "--phase", "source",
    "--rules", rulesPath,
    "--deps-dir", extDeps,
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(prodFail.status, 1);
  assert.ok(JSON.parse(prodFail.stdout).blockingFindings.some(
    (f) => f.classification === "production-dependency" && f.location.startsWith("@deps/node_modules/neutral-pkg/"),
  ));

  // Restore clean prod dep, then add unknown (undeclared) package -> must fail closed.
  writeFileSync(join(extDeps, "neutral-pkg/index.js"), "export const ok = true;\n");
  mkdirSync(join(extDeps, "zz-unknown"), { recursive: true });
  writeFileSync(join(extDeps, "zz-unknown/index.js"), 'export const unk = "zzbrandalpha";\n');
  writeRel(fixture.repo, "product/app/src-next/unk-ref.ts", 'import "zz-unknown";\n');
  const unkFail = runCli(fixture, [
    "--phase", "source",
    "--rules", rulesPath,
    "--deps-dir", extDeps,
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(unkFail.status, 1);
  assert.ok(JSON.parse(unkFail.stdout).blockingFindings.some(
    (f) => f.classification === "production-dependency" && f.location.startsWith("@deps/node_modules/zz-unknown/"),
  ));

  // Sibling package.json next to external --deps-dir takes precedence over repo product/app/package.json.
  rmSync(join(fixture.repo, "product/app/src-next/unk-ref.ts"), { force: true });
  writeFileSync(join(fixture.dir, "deps-cache", "package.json"), JSON.stringify({
    dependencies: { "neutral-pkg": "1.0.0", "zz-vite": "1.0.0" },
  }));
  const siblingProd = runCli(fixture, [
    "--phase", "source",
    "--rules", rulesPath,
    "--deps-dir", extDeps,
    "--root", fixture.repo,
    "--json",
  ]);
  assert.equal(siblingProd.status, 1);
  assert.ok(JSON.parse(siblingProd.stdout).blockingFindings.some(
    (f) => f.classification === "production-dependency" && f.location.startsWith("@deps/node_modules/zz-vite/"),
  ));
});

test("compareSidecarBinaries allows only Mach-O re-signing with identical payload and valid signature (fail-closed)", (t) => {
  const fixture = createFixture(t);
  const staged = join(fixture.dir, "staged");
  const resigned = join(fixture.dir, "resigned");
  const tamperedPayload = join(fixture.dir, "tampered-payload");
  const tamperedFileoff = join(fixture.dir, "tampered-fileoff");
  const trailingBytes = join(fixture.dir, "trailing-bytes");
  const rawScriptA = join(fixture.dir, "script-a");
  const rawScriptB = join(fixture.dir, "script-b");

  const baseBuf = buildSyntheticMachO64({ sigBytes: Buffer.alloc(0x100, 0xaa), vmSizePad: 0x100n });
  const resignedBuf = buildSyntheticMachO64({ sigBytes: Buffer.alloc(0x1200, 0xbb), vmSizePad: 0x100n });
  const tamperedPayloadBuf = Buffer.from(resignedBuf);
  tamperedPayloadBuf[0xf0] ^= 0xff; // 1-bit flip in unsigned payload region
  const tamperedFileoffBuf = buildSyntheticMachO64({
    sigBytes: Buffer.alloc(0x1200, 0xbb),
    linkeditFileOff: 0xf0,
  });
  const trailingBuf = buildSyntheticMachO64({
    sigBytes: Buffer.alloc(0x1200, 0xbb),
    trailing: Buffer.from([0x00]),
  });

  writeFileSync(staged, baseBuf);
  writeFileSync(resigned, resignedBuf);
  writeFileSync(tamperedPayload, tamperedPayloadBuf);
  writeFileSync(tamperedFileoff, tamperedFileoffBuf);
  writeFileSync(trailingBytes, trailingBuf);
  writeFileSync(rawScriptA, "#!/bin/sh\necho a\n");
  writeFileSync(rawScriptB, "#!/bin/sh\necho b\n");

  assert.ok(parseMachOSigningLayout(baseBuf));
  assert.equal(parseMachOSigningLayout(trailingBuf), null);

  // Exact byte match passes without invoking signature check.
  assert.deepEqual(
    compareSidecarBinaries(staged, staged, { verifySignature: () => false }),
    { ok: true, mode: "exact-byte-match", reason: null },
  );

  // Re-signed Mach-O with identical unsigned payload passes when signature verifies.
  assert.deepEqual(
    compareSidecarBinaries(resigned, staged, { verifySignature: () => true }),
    { ok: true, mode: "macho-resigned-verified", reason: null },
  );

  // Same re-signed Mach-O fails closed when signature verification fails.
  assert.deepEqual(
    compareSidecarBinaries(resigned, staged, { verifySignature: () => false }),
    { ok: false, mode: "macho-signature-invalid", reason: "sidecar-signature-invalid" },
  );

  // 1-bit mutation inside unsigned payload fails closed.
  assert.deepEqual(
    compareSidecarBinaries(tamperedPayload, staged, { verifySignature: () => true }),
    { ok: false, mode: "macho-payload-mismatch", reason: "sidecar-mismatch" },
  );

  // Mutated __LINKEDIT.fileoff (still structurally valid) fails closed.
  assert.deepEqual(
    compareSidecarBinaries(tamperedFileoff, staged, { verifySignature: () => true }),
    { ok: false, mode: "macho-payload-offset-mismatch", reason: "sidecar-mismatch" },
  );

  // Trailing unauthenticated bytes fail closed.
  assert.deepEqual(
    compareSidecarBinaries(trailingBytes, staged, { verifySignature: () => true }),
    { ok: false, mode: "raw-mismatch", reason: "sidecar-mismatch" },
  );

  // Non-Mach-O scripts with different bytes fail closed.
  assert.deepEqual(
    compareSidecarBinaries(rawScriptB, rawScriptA, { verifySignature: () => true }),
    { ok: false, mode: "raw-mismatch", reason: "sidecar-mismatch" },
  );
});

test("bundle phase honors --binaries-dir and verifies real codesign re-signed Mach-O sidecar on macOS", (t) => {
  if (process.platform !== "darwin") {
    t.skip("macOS codesign verification test");
    return;
  }
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const { bundleDir, extDir } = createBundleCoverage(fixture.repo);
  const customBinDir = join(fixture.dir, "custom-binaries");
  mkdirSync(customBinDir, { recursive: true });
  const triple = "aarch64-apple-darwin";
  const sidecarNames = ["automation-server", "openlumind-brain", "openlumind-browser-host"];
  for (const name of sidecarNames) {
    const src = join(fixture.repo, "product/app/src-tauri/binaries", `${name}-${triple}`);
    copyFileSync(src, join(customBinDir, `${name}-${triple}`));
    chmodSync(join(customBinDir, `${name}-${triple}`), 0o755);
  }

  // Replace automation-server with a real thin 64-bit Mach-O binary extracted from /bin/echo,
  // re-sign the bundle copy with a different identifier to change LC_CODE_SIGNATURE size.
  const stagedAuto = join(customBinDir, `automation-server-${triple}`);
  const bundledAuto = join(bundleDir, "Contents/MacOS/automation-server");
  let extracted = false;
  for (const arch of ["arm64", "arm64e", "x86_64"]) {
    const thin = spawnSync("/usr/bin/lipo", ["-thin", arch, "/bin/echo", "-output", stagedAuto], { encoding: "utf8" });
    if (thin.status === 0) {
      extracted = true;
      break;
    }
  }
  if (!extracted) {
    copyFileSync("/bin/echo", stagedAuto);
  }
  chmodSync(stagedAuto, 0o755);
  copyFileSync(stagedAuto, bundledAuto);
  chmodSync(bundledAuto, 0o755);
  const signStaged = spawnSync("/usr/bin/codesign", ["--force", "--sign", "-", "--identifier", "test.staged.auto", stagedAuto], { encoding: "utf8" });
  assert.equal(signStaged.status, 0, signStaged.stderr);
  const signBundle = spawnSync("/usr/bin/codesign", ["--force", "--sign", "-", "--identifier", "test.bundle.auto.resigned.longer", bundledAuto], { encoding: "utf8" });
  assert.equal(signBundle.status, 0, signBundle.stderr);
  assert.notEqual(sha256File(stagedAuto), sha256File(bundledAuto));

  const rules = baseRules({ requiredCoverage: [] });
  const rulesPath = writeRules(fixture.dir, rules);
  const okCli = runCli(fixture, [
    "--phase", "bundle",
    "--rules", rulesPath,
    "--root", fixture.repo,
    "--bundle", bundleDir,
    "--extension-dir", extDir,
    "--binaries-dir", customBinDir,
    "--json",
  ]);
  assert.equal(okCli.status, 0, okCli.stderr + okCli.stdout);

  // Corrupting a byte inside the CodeDirectory signature blob must fail closed with sidecar-signature-invalid.
  const badBuf = Buffer.from(readFileSync(bundledAuto));
  const layout = parseMachOSigningLayout(badBuf);
  assert.ok(layout);
  badBuf[layout.codeSig.dataoff + 32] ^= 0xff;
  writeFileSync(bundledAuto, badBuf);
  const badSigCli = runCli(fixture, [
    "--phase", "bundle",
    "--rules", rulesPath,
    "--root", fixture.repo,
    "--bundle", bundleDir,
    "--extension-dir", extDir,
    "--binaries-dir", customBinDir,
    "--json",
  ]);
  assert.equal(badSigCli.status, 1);
  const badSigReport = JSON.parse(badSigCli.stdout);
  assert.ok(badSigReport.missingCoverage.some((e) => e.reason === "sidecar-signature-invalid"));
});

test("bundle phase --binaries-dir replaces default sidecar-binaries and fails closed when missing or empty", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const { bundleDir, extDir } = createBundleCoverage(fixture.repo);
  const triple = "aarch64-apple-darwin";
  const sidecarNames = ["automation-server", "openlumind-brain", "openlumind-browser-host"];

  // Poison the default repo binaries directory so any accidental fallback triggers blocking findings.
  const defaultBinDir = join(fixture.repo, "product/app/src-tauri/binaries");
  for (const name of sidecarNames) {
    writeFileSync(join(defaultBinDir, `${name}-${triple}`), "#!/bin/sh\necho zzbrandalpha\n");
    chmodSync(join(defaultBinDir, `${name}-${triple}`), 0o755);
  }

  // Create a clean external binaries directory matching the bundle copies.
  const customBinDir = join(fixture.dir, "clean-binaries");
  mkdirSync(customBinDir, { recursive: true });
  for (const name of sidecarNames) {
    const src = join(bundleDir, "Contents/MacOS", name);
    copyFileSync(src, join(customBinDir, `${name}-${triple}`));
    chmodSync(join(customBinDir, `${name}-${triple}`), 0o755);
  }

  const rules = baseRules({ requiredCoverage: [] });
  const rulesPath = writeRules(fixture.dir, rules);

  // With --binaries-dir, default poisoned dir must NOT be scanned and coverage must list the override.
  const okCli = runCli(fixture, [
    "--phase", "bundle",
    "--rules", rulesPath,
    "--root", fixture.repo,
    "--bundle", bundleDir,
    "--extension-dir", extDir,
    "--binaries-dir", customBinDir,
    "--json",
  ]);
  assert.equal(okCli.status, 0, okCli.stderr + okCli.stdout);
  const okReport = JSON.parse(okCli.stdout);
  assert.equal(okReport.ok, true);
  assert.equal(okReport.summary.blockingFindings, 0);
  const sidecarCoverage = okReport.coverage.filter((e) => e.kind === "sidecar-binaries");
  assert.equal(sidecarCoverage.length, 1);
  assert.equal(sidecarCoverage[0].path, customBinDir);
  assert.equal(sidecarCoverage[0].ok, true);
  assert.ok(sidecarCoverage[0].filesScanned >= 3);
  assert.equal(
    okReport.coverage.some((e) => e.path === "product/app/src-tauri/binaries"),
    false,
    "default sidecar directory must be replaced when --binaries-dir is supplied",
  );

  // Without --binaries-dir, default dir stays in coverage and triggers blocking finding from poisoned sidecars.
  const defaultCli = runCli(fixture, [
    "--phase", "bundle",
    "--rules", rulesPath,
    "--root", fixture.repo,
    "--bundle", bundleDir,
    "--extension-dir", extDir,
    "--json",
  ]);
  assert.equal(defaultCli.status, 1);
  const defaultReport = JSON.parse(defaultCli.stdout);
  assert.ok(defaultReport.coverage.some((e) => e.path === "product/app/src-tauri/binaries" && e.kind === "sidecar-binaries"));
  assert.ok(defaultReport.blockingFindings.some((f) => f.location.startsWith("product/app/src-tauri/binaries/")));

  // Missing --binaries-dir must fail closed with reason=missing.
  const missingBinDir = join(fixture.dir, "does-not-exist-binaries");
  const missingCli = runCli(fixture, [
    "--phase", "bundle",
    "--rules", rulesPath,
    "--root", fixture.repo,
    "--bundle", bundleDir,
    "--extension-dir", extDir,
    "--binaries-dir", missingBinDir,
    "--json",
  ]);
  assert.equal(missingCli.status, 1);
  const missingReport = JSON.parse(missingCli.stdout);
  assert.ok(missingReport.missingCoverage.some((e) => e.kind === "sidecar-binaries" && e.reason === "missing"));

  // Empty --binaries-dir must fail closed with reason=empty-dir.
  const emptyBinDir = join(fixture.dir, "empty-binaries");
  mkdirSync(emptyBinDir, { recursive: true });
  const emptyCli = runCli(fixture, [
    "--phase", "bundle",
    "--rules", rulesPath,
    "--root", fixture.repo,
    "--bundle", bundleDir,
    "--extension-dir", extDir,
    "--binaries-dir", emptyBinDir,
    "--json",
  ]);
  assert.equal(emptyCli.status, 1);
  const emptyReport = JSON.parse(emptyCli.stdout);
  assert.ok(emptyReport.missingCoverage.some((e) => e.kind === "sidecar-binaries" && e.reason === "empty-dir"));
});

function buildSyntheticLargeMachO64(totalBytes, writes = []) {
  const buf = Buffer.alloc(totalBytes, 0);
  // Minimal valid mach_header_64 (LE, MH_EXECUTE, 1 load command LC_UUID of 24 bytes).
  buf.writeUInt32LE(0xfeedfacf, 0);
  buf.writeUInt32LE(0x0100000c, 4); // CPU_TYPE_ARM64
  buf.writeUInt32LE(0, 8);
  buf.writeUInt32LE(2, 12); // MH_EXECUTE
  buf.writeUInt32LE(1, 16); // ncmds
  buf.writeUInt32LE(24, 20); // sizeofcmds
  buf.writeUInt32LE(0, 24);
  buf.writeUInt32LE(0, 28);
  // LC_UUID (cmd=0x1b, cmdsize=24)
  buf.writeUInt32LE(0x1b, 32);
  buf.writeUInt32LE(24, 36);
  for (const { offset, data } of writes) {
    data.copy(buf, offset);
  }
  return buf;
}

test("large executable Mach-O (>32MB) uses streaming sliding-window scan without dropping cross-boundary hits", (t) => {
  const fixture = createFixture(t);
  const size = 33 * 1024 * 1024;
  const rules = baseRules({
    requiredCoverage: [{ path: "bins", kind: "build-output" }],
  });
  const binDir = join(fixture.repo, "bins");
  mkdirSync(binDir, { recursive: true });

  // Clean >32MB Mach-O passes with zero partials and zero blocking findings.
  const cleanMachO = join(binDir, "clean-exe");
  writeFileSync(cleanMachO, buildSyntheticLargeMachO64(size));
  const cleanReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(cleanReport.ok, true, JSON.stringify(cleanReport.partials));
  assert.equal(cleanReport.summary.partialCoverage, 0);
  assert.equal(cleanReport.summary.blockingFindings, 0);

  // Poisoned >32MB Mach-O with ASCII straddling 4MB, UTF-16LE p0 straddling 8MB, and UTF-16LE p1 straddling 12MB.
  // Prefix UTF-16LE runs with 0x01 so preceding zero padding cannot synthesize a shifted UTF-16BE alias.
  const asciiToken = Buffer.from("zzbrandalpha", "ascii");
  const u16p0Token = Buffer.from("zzbrandbeta", "utf16le");
  const u16p1Token = Buffer.from("zzold-domain.test", "utf16le");
  const dirtyMachO = join(binDir, "dirty-exe");
  writeFileSync(dirtyMachO, buildSyntheticLargeMachO64(size, [
    { offset: 4 * 1024 * 1024 - 5, data: asciiToken },
    { offset: 8 * 1024 * 1024 - 7, data: Buffer.from([0x01]) },
    { offset: 8 * 1024 * 1024 - 6, data: u16p0Token },
    { offset: 12 * 1024 * 1024 - 6, data: Buffer.from([0x01]) },
    { offset: 12 * 1024 * 1024 - 5, data: u16p1Token },
  ]));
  const dirtyReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(dirtyReport.ok, false);
  assert.equal(dirtyReport.partials.some((p) => p.reason === "file-size-limit"), false);
  const dirtyHits = dirtyReport.blockingFindings.filter((f) => f.location === "bins/dirty-exe");
  assert.equal(dirtyHits.length, 3, JSON.stringify(dirtyHits));
  assert.ok(dirtyHits.some((f) => f.category === "brand" && f.occurrences === 1));
  assert.equal(dirtyHits.filter((f) => f.category === "brand").length, 2);
  assert.equal(dirtyHits.filter((f) => f.category === "legacy-domain").length, 1);
  assertNoRuleLeak(JSON.stringify(dirtyReport), rules);

  // >32MB non-Mach-O file and spoofed Mach-O with corrupt load commands still trigger file-size-limit.
  const plainBig = join(binDir, "plain-big.bin");
  writeFileSync(plainBig, Buffer.alloc(size, 0x41));
  const spoofMachO = join(binDir, "spoof-macho");
  const spoofBuf = Buffer.alloc(size, 0);
  spoofBuf.writeUInt32LE(0xfeedfacf, 0);
  spoofBuf.writeUInt32LE(2, 12);
  spoofBuf.writeUInt32LE(1, 16);
  spoofBuf.writeUInt32LE(24, 20);
  spoofBuf.writeUInt32LE(0x1b, 32);
  spoofBuf.writeUInt32LE(3, 36); // invalid non-multiple-of-4 cmdsize
  writeFileSync(spoofMachO, spoofBuf);

  rmSync(dirtyMachO, { force: true });
  const partialReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(partialReport.ok, false);
  assert.ok(partialReport.partials.some((p) => p.path === "bins/plain-big.bin" && p.reason === "file-size-limit"));
  assert.ok(partialReport.partials.some((p) => p.path === "bins/spoof-macho" && p.reason === "file-size-limit"));
});

function encodeMarshalShortAscii(str) {
  const b = Buffer.from(str, "latin1");
  return Buffer.concat([Buffer.from([0x7a, b.length]), b]);
}

function encodeMarshalInt(val) {
  const b = Buffer.alloc(5);
  b[0] = 0x69;
  b.writeInt32LE(val, 1);
  return b;
}

function buildSyntheticPyz(modules) {
  // modules: [{ name, ispkg, rawBytes }]
  const chunks = [];
  const header = Buffer.alloc(12);
  header.write("PYZ\0", 0, "latin1");
  Buffer.from([0xcb, 0x0d, 0x0d, 0x0a]).copy(header, 4);
  chunks.push(header);
  let pos = 12;
  const tocParts = [];
  const countBuf = Buffer.alloc(5);
  countBuf[0] = 0x5b; // '[' list
  countBuf.writeUInt32LE(modules.length, 1);
  tocParts.push(countBuf);
  for (const mod of modules) {
    const compressed = mod.lenOverride !== undefined
      ? mod.rawBytes
      : (mod.ispkg === 3 ? Buffer.alloc(0) : deflateSync(mod.rawBytes));
    chunks.push(compressed);
    const entryLen = mod.lenOverride ?? compressed.length;
    tocParts.push(Buffer.from([0x29, 0x02])); // small_tuple(2)
    tocParts.push(encodeMarshalShortAscii(mod.name));
    tocParts.push(Buffer.from([0x29, 0x03])); // small_tuple(3)
    tocParts.push(encodeMarshalInt(mod.ispkg ?? 0));
    tocParts.push(encodeMarshalInt(pos));
    tocParts.push(encodeMarshalInt(entryLen));
    pos += compressed.length;
  }
  header.writeInt32BE(pos, 8);
  chunks.push(...tocParts);
  return Buffer.concat(chunks);
}

function buildSyntheticPyInstaller({ bootloaderExtra = Buffer.alloc(0), entries = [], corruptCookie = false, badTocLen = null } = {}) {
  const headerSize = 32;
  const cmdSize = 24;
  const header = Buffer.alloc(headerSize + cmdSize + 64 + bootloaderExtra.length, 0);
  header.writeUInt32LE(0xfeedfacf, 0);
  header.writeUInt32LE(0x0100000c, 4);
  header.writeUInt32LE(2, 12); // MH_EXECUTE
  header.writeUInt32LE(1, 16);
  header.writeUInt32LE(cmdSize, 20);
  header.writeUInt32LE(0x1b, 32); // LC_UUID
  header.writeUInt32LE(cmdSize, 36);
  if (bootloaderExtra.length > 0) {
    bootloaderExtra.copy(header, headerSize + cmdSize + 32);
  }

  const dataChunks = [];
  const tocChunks = [];
  let entryPos = 0;
  for (const entry of entries) {
    const rawData = entry.rawData ?? Buffer.alloc(0);
    const cflag = entry.cflag ?? 0;
    const stored = entry.storedOverride ?? (cflag === 1 ? deflateSync(rawData) : rawData);
    const uncmprLen = entry.uncmprLenOverride ?? rawData.length;
    const nameBuf = Buffer.from(`${entry.name}\0`, "utf8");
    const entryLen = 18 + nameBuf.length;
    const tocHeader = Buffer.alloc(18);
    tocHeader.writeUInt32BE(entryLen, 0);
    tocHeader.writeUInt32BE(entry.entryPosOverride ?? entryPos, 4);
    tocHeader.writeUInt32BE(stored.length, 8);
    tocHeader.writeUInt32BE(uncmprLen, 12);
    tocHeader[16] = cflag;
    tocHeader[17] = (entry.typecode ?? "x").charCodeAt(0);
    tocChunks.push(tocHeader, nameBuf);
    dataChunks.push(stored);
    entryPos += stored.length;
  }

  const tocBuf = Buffer.concat(tocChunks);
  const cookie = Buffer.alloc(88, 0);
  Buffer.from([0x4d, 0x45, 0x49, 0x0c, 0x0b, 0x0a, 0x0b, 0x0e]).copy(cookie, 0);
  const tocLen = badTocLen ?? tocBuf.length;
  const pkgLen = entryPos + tocBuf.length + 88;
  cookie.writeUInt32BE(corruptCookie ? pkgLen + 999 : pkgLen, 8);
  cookie.writeUInt32BE(entryPos, 12);
  cookie.writeUInt32BE(tocLen, 16);
  cookie.writeUInt32BE(312, 20);
  cookie.write("libpython3.12.dylib", 24, "ascii");

  return Buffer.concat([header, ...dataChunks, tocBuf, cookie]);
}

test("PyInstaller onefile parser scans bootloader, uncompressed/compressed members, PYZ.pyz, exactExemptions, and fails closed", (t) => {
  const fixture = createFixture(t);
  const binDir = join(fixture.repo, "bins");
  mkdirSync(binDir, { recursive: true });

  const exemptedLine = "note: zzbrandalpha reference";
  const exemptedText = `header\n${exemptedLine}\nfooter\n`;
  const exemptedBuf = Buffer.from(exemptedText, "utf8");
  const exemptedFileSha = createHash("sha256").update(exemptedBuf).digest("hex");
  const exemptedLineSha = createHash("sha256").update(Buffer.from(exemptedLine, "utf8")).digest("hex");

  const rules = baseRules({
    requiredCoverage: [{ path: "bins", kind: "build-output" }],
    exactExemptions: [
      {
        path: "product/local_brain_gateway/bundled_skills/demo/SKILL.md",
        line: 2,
        category: "brand",
        lineSha256: exemptedLineSha,
        fileSha256: exemptedFileSha,
        reason: "synthetic test exemption",
      },
    ],
  });

  // Clean archive with uncompressed, compressed, PYZ (including PEP 420 namespace package), and exact-exempted text member.
  const cleanPyz = buildSyntheticPyz([
    { name: "pkg.clean", ispkg: 0, rawBytes: Buffer.from("\x00\x01clean module bytecode\x00") },
    { name: "pkg.ns", ispkg: 3, rawBytes: Buffer.alloc(0) },
  ]);
  const cleanBin = join(binDir, "pyi-clean");
  writeFileSync(cleanBin, buildSyntheticPyInstaller({
    entries: [
      { name: "plain.bin", typecode: "b", cflag: 0, rawData: Buffer.from("\x00clean-uncompressed\x00") },
      { name: "comp.bin", typecode: "b", cflag: 1, rawData: Buffer.from("\x00clean-compressed\x00") },
      { name: "bundled_skills/demo/SKILL.md", typecode: "x", cflag: 1, rawData: exemptedBuf },
      { name: "PYZ.pyz", typecode: "z", cflag: 0, rawData: cleanPyz },
    ],
  }));
  const cleanReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(cleanReport.ok, true, JSON.stringify({ blocking: cleanReport.blockingFindings, partials: cleanReport.partials }));
  assert.ok(cleanReport.summary.archivesScanned >= 2);
  assert.equal(cleanReport.summary.blockingFindings, 0);
  assert.equal(cleanReport.summary.partialCoverage, 0);
  assert.equal(cleanReport.exemptedFindings.length, 1);
  assert.ok(cleanReport.exemptedFindings[0].location.endsWith("!bundled_skills/demo/SKILL.md:2"));
  assertNoRuleLeak(JSON.stringify(cleanReport), rules);

  // Dirty archive: bootloader hit + cflag=0 hit + cflag=1 hit + PYZ hit + tampered exempted file + bare filename spoof.
  const dirtyPyz = buildSyntheticPyz([
    { name: "pkg.bad", ispkg: 0, rawBytes: Buffer.from("\x00zzold-domain.test\x00") },
  ]);
  const tamperedExemptBuf = Buffer.from(`header!\n${exemptedLine}\nfooter\n`, "utf8");
  const dirtyBin = join(binDir, "pyi-dirty");
  writeFileSync(dirtyBin, buildSyntheticPyInstaller({
    bootloaderExtra: Buffer.from("zzbrandbeta\0", "ascii"),
    entries: [
      { name: "uncomp.bin", typecode: "b", cflag: 0, rawData: Buffer.from("\x00zzbrandalpha\x00") },
      { name: "comp.bin", typecode: "b", cflag: 1, rawData: Buffer.from("\x00zzbrandbeta\x00") },
      { name: "bundled_skills/demo/SKILL.md", typecode: "x", cflag: 1, rawData: tamperedExemptBuf },
      { name: "SKILL.md", typecode: "x", cflag: 0, rawData: exemptedBuf },
      { name: "PYZ.pyz", typecode: "z", cflag: 0, rawData: dirtyPyz },
    ],
  }));
  const dirtyReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(dirtyReport.ok, false);
  const locs = dirtyReport.blockingFindings.map((f) => f.location);
  assert.ok(locs.includes("bins/pyi-dirty"), "bootloader hit must not be missed");
  assert.ok(locs.includes("bins/pyi-dirty!uncomp.bin"), "uncompressed member hit must be reported");
  assert.ok(locs.includes("bins/pyi-dirty!comp.bin"), "compressed member hit must be reported");
  assert.ok(locs.includes("bins/pyi-dirty!bundled_skills/demo/SKILL.md:2"), "tampered exempted member must block");
  assert.ok(locs.includes("bins/pyi-dirty!SKILL.md:2"), "bare filename must not match suffix exemption");
  assert.ok(locs.includes("bins/pyi-dirty!PYZ.pyz!pkg.bad"), "nested PYZ hit must be reported");
  assertNoRuleLeak(JSON.stringify(dirtyReport), rules);

  // Fail-closed on corrupt cookie, corrupt zlib member, oversized uncmprLen, and corrupt PYZ.
  rmSync(dirtyBin, { force: true });
  writeFileSync(join(binDir, "pyi-corrupt-cookie"), buildSyntheticPyInstaller({ corruptCookie: true }));
  writeFileSync(join(binDir, "pyi-corrupt-zlib"), buildSyntheticPyInstaller({
    entries: [
      { name: "bad.bin", typecode: "b", cflag: 1, storedOverride: Buffer.from("not-valid-zlib"), uncmprLenOverride: 16 },
    ],
  }));
  writeFileSync(join(binDir, "pyi-over-limit"), buildSyntheticPyInstaller({
    entries: [
      { name: "huge.bin", typecode: "b", cflag: 1, rawData: Buffer.from("x"), uncmprLenOverride: 64 * 1024 * 1024 },
    ],
  }));
  writeFileSync(join(binDir, "pyi-corrupt-pyz"), buildSyntheticPyInstaller({
    entries: [
      { name: "PYZ.pyz", typecode: "z", cflag: 0, rawData: Buffer.from("PYZ\0\x00\x00\x00\x00\x00\x00\x00\x0cBADMARSHAL") },
    ],
  }));
  const badReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(badReport.ok, false);
  assert.ok(badReport.partials.some((p) => p.path === "bins/pyi-corrupt-cookie" && p.reason === "archive-corrupt"));
  assert.ok(badReport.partials.some((p) => p.path === "bins/pyi-corrupt-zlib" && p.reason === "inflate-error"));
  assert.ok(badReport.partials.some((p) => p.path === "bins/pyi-over-limit" && p.reason === "decompressed-size-limit"));
  assert.ok(badReport.partials.some((p) => p.path === "bins/pyi-corrupt-pyz" && p.reason === "archive-corrupt"));
});

test("Enhancement A: RFC 7932 static dictionary block matches exact SHA-256 only (fail-closed)", (t) => {
  const realBin = join(WORKTREE_ROOT, "product/app/target-next/release/bundle/macos/OpenLumind Next.app/Contents/MacOS/lumind-ide");
  let dictBytes = null;
  try {
    const raw = readFileSync(realBin);
    const prefix = Buffer.from("74696d65646f776e6c6966656c656674", "hex");
    const idx = raw.indexOf(prefix);
    if (idx >= 0 && idx + RFC7932_BROTLI_DICT_BYTES <= raw.length) {
      const slice = raw.subarray(idx, idx + RFC7932_BROTLI_DICT_BYTES);
      if (createHash("sha256").update(slice).digest("hex") === RFC7932_BROTLI_DICT_SHA256) {
        dictBytes = Buffer.from(slice);
      }
    }
  } catch {
    dictBytes = null;
  }
  assert.ok(dictBytes, "test requires exact RFC 7932 dictionary block from local bundle");

  // Pick a real 8-char ASCII word inside the static dict (no hardcoded sensitive token).
  const sampleWord = dictBytes.subarray(0, 4).toString("latin1"); // "time"
  const fixture = createFixture(t);
  const rules = baseRules({
    patterns: [
      { id: "dict-word", category: "brand", match: "token", values: [sampleWord] },
      { id: "dom", category: "domain", match: "domain", values: ["zzold-domain.test"] },
      { id: "em", category: "email", match: "email", values: ["nobody@zzold-domain.test"] },
    ],
    requiredCoverage: [{ path: "bin", kind: "build-output" }],
  });

  const makeMachO = (payload) => {
    const buf = Buffer.alloc(33 * 1024 * 1024, 0);
    buf.writeUInt32LE(0xfeedfacf, 0);
    buf.writeUInt32LE(2, 12); // MH_EXECUTE
    buf.writeUInt32LE(1, 16); // ncmds = 1
    buf.writeUInt32LE(8, 20); // sizeofcmds = 8
    buf.writeUInt32LE(0, 32); // LC_NONE
    buf.writeUInt32LE(8, 36); // cmdsize = 8
    payload.copy(buf, 1024 * 1024);
    return buf;
  };
  const binPath = join(fixture.repo, "bin/large-macho");
  mkdirSync(dirname(binPath), { recursive: true });

  // 1) Pure intact RFC 7932 dict -> classified as third-party-static-dict, ok=true.
  writeFileSync(binPath, makeMachO(dictBytes));
  chmodSync(binPath, 0o755);
  const cleanReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(cleanReport.ok, true, JSON.stringify(cleanReport.blockingFindings));
  assert.ok(cleanReport.summary.bytesScanned >= 33 * 1024 * 1024, "must use streaming Mach-O scanner");
  assert.equal(cleanReport.summary.blockingFindings, 0);
  assert.ok((cleanReport.classifications["third-party-static-dict"] ?? 0) >= 1);

  // 2) Flip 1 byte in dictionary -> SHA-256 mismatch -> MUST block.
  const tampered = Buffer.from(dictBytes);
  tampered[tampered.length - 1] ^= 0x01;
  writeFileSync(binPath, makeMachO(tampered));
  chmodSync(binPath, 0o755);
  const tamperedReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(tamperedReport.ok, false);
  assert.ok(tamperedReport.summary.blockingFindings >= 1);

  // 3) Intact dictionary PLUS same token outside its range -> MUST block.
  const withOutside = Buffer.concat([dictBytes, Buffer.from(`\x00${sampleWord}\x00`, "latin1")]);
  writeFileSync(binPath, makeMachO(withOutside));
  chmodSync(binPath, 0o755);
  const outsideReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(outsideReport.ok, false);
  assert.ok(outsideReport.summary.blockingFindings >= 1);
});

test("Enhancement B: Brotli codegen assets decompress and re-scan against dist-next (fail-closed)", (t) => {
  const fixture = createFixture(t);
  createSourceCoverage(fixture.repo);
  const lines = [];
  for (let i = 0; i < 600; i += 1) {
    const h = createHash("sha256").update(`item-${i}`).digest("hex").slice(0, 12);
    lines.push(`export const v${i}_${h} = (${i} * 37) ^ 0x${h.slice(0, 6)};`);
  }
  const cleanJs = Buffer.from(lines.join("\n") + "\n", "utf8");
  const compressed = brotliCompressSync(cleanJs);
  assert.ok(compressed.length >= 64);
  // Extract a 4-char ASCII substring from the compressed stream itself to simulate a random ciphertext collision.
  let collisionToken = null;
  for (let i = 0; i + 4 <= compressed.length; i += 1) {
    const s = compressed.subarray(i, i + 4).toString("latin1");
    if (/^[A-Za-z]{4}$/.test(s)) {
      const prev = i > 0 ? compressed[i - 1] : 0;
      const next = i + 4 < compressed.length ? compressed[i + 4] : 0;
      const isAlpha = (b) => (b >= 65 && b <= 90) || (b >= 97 && b <= 122);
      if (!isAlpha(prev) && !isAlpha(next) && !cleanJs.toString("utf8").includes(s)) {
        collisionToken = s;
        break;
      }
    }
  }
  assert.ok(collisionToken, "expected a 4-letter ASCII collision token inside brotli stream");

  const distFile = join(fixture.repo, "product/app/dist-next/assets/clean.js");
  mkdirSync(dirname(distFile), { recursive: true });
  writeFileSync(distFile, cleanJs);
  const assetsDir = join(fixture.repo, "codegen-assets");
  mkdirSync(assetsDir, { recursive: true });
  writeFileSync(join(assetsDir, "clean.js.br"), compressed);

  const makeMachO = (payload) => {
    const buf = Buffer.alloc(33 * 1024 * 1024, 0);
    buf.writeUInt32LE(0xfeedfacf, 0);
    buf.writeUInt32LE(2, 12); // MH_EXECUTE
    buf.writeUInt32LE(1, 16); // ncmds = 1
    buf.writeUInt32LE(8, 20); // sizeofcmds = 8
    buf.writeUInt32LE(0, 32); // LC_NONE
    buf.writeUInt32LE(8, 36); // cmdsize = 8
    payload.copy(buf, 1024 * 1024);
    return buf;
  };
  const binPath = join(fixture.repo, "bin/app-macho");
  mkdirSync(dirname(binPath), { recursive: true });
  writeFileSync(binPath, makeMachO(compressed));
  chmodSync(binPath, 0o755);

  const rules = baseRules({
    patterns: [
      { id: "br-tok", category: "brand", match: "token", values: [collisionToken] },
      { id: "dom", category: "domain", match: "domain", values: ["zzold-domain.test"] },
      { id: "em", category: "email", match: "email", values: ["nobody@zzold-domain.test"] },
    ],
    requiredCoverage: [{ path: "bin", kind: "build-output" }],
  });

  // 1) Without --codegen-assets-dir -> fail-closed, MUST block.
  const withoutAssets = verifyNextIndependence({ rules, root: fixture.repo, phase: "source" });
  assert.equal(withoutAssets.ok, false);
  assert.ok(withoutAssets.summary.blockingFindings >= 1);

  // 2) With verified --codegen-assets-dir matching dist-next -> compressed collision downgraded, ok=true.
  const withAssets = verifyNextIndependence({
    rules,
    root: fixture.repo,
    phase: "source",
    codegenAssetsDir: assetsDir,
  });
  assert.equal(withAssets.ok, true, JSON.stringify(withAssets.blockingFindings));
  assert.ok(withAssets.summary.bytesScanned >= 33 * 1024 * 1024, "must use streaming Mach-O scanner");
  assert.ok((withAssets.classifications["compressed-verified-asset"] ?? 0) >= 1);

  // 3) Tamper 1 byte in Mach-O compressed stream -> SHA-256 mismatch -> MUST block.
  const tamperedStream = Buffer.from(compressed);
  tamperedStream[tamperedStream.length - 1] ^= 0x01;
  writeFileSync(binPath, makeMachO(tamperedStream));
  chmodSync(binPath, 0o755);
  const tamperedReport = verifyNextIndependence({
    rules,
    root: fixture.repo,
    phase: "source",
    codegenAssetsDir: assetsDir,
  });
  assert.equal(tamperedReport.ok, false);

  // 4) Inject prohibited word into plaintext before compression -> decompressed rescan MUST block.
  const dirtyJs = Buffer.concat([cleanJs, Buffer.from("\n// zzold-domain.test\n", "utf8")]);
  const dirtyCompressed = brotliCompressSync(dirtyJs);
  writeFileSync(distFile, dirtyJs);
  writeFileSync(join(assetsDir, "clean.js.br"), dirtyCompressed);
  writeFileSync(binPath, makeMachO(dirtyCompressed));
  chmodSync(binPath, 0o755);
  const injectedReport = verifyNextIndependence({
    rules,
    root: fixture.repo,
    phase: "source",
    codegenAssetsDir: assetsDir,
  });
  assert.equal(injectedReport.ok, false);
  assert.ok(injectedReport.blockingFindings.some((f) => f.category === "domain"));
});

test("Enhancement C: PyInstaller trustedRuntimeMembers require exact member+size+SHA-256 and integrity manifest (fail-closed)", (t) => {
  const fixture = createFixture(t);
  const binDir = join(fixture.repo, "bins");
  mkdirSync(binDir, { recursive: true });
  const certBytes = Buffer.from("# public ca cert\nzzbrandalpha\n", "utf8");
  const guardBytes = Buffer.from("\x00legacy_dir/old_sub/\x00", "latin1");
  const pyzModBytes = Buffer.from("\x00zzbrandbeta\x00", "latin1");
  const sha = (b) => createHash("sha256").update(b).digest("hex");

  const pyz = buildSyntheticPyz([
    { name: "tokenize", ispkg: 0, rawBytes: pyzModBytes },
  ]);
  const pyiBin = join(binDir, "pyi-runtime");
  writeFileSync(pyiBin, buildSyntheticPyInstaller({
    entries: [
      { name: "certifi/cacert.pem", typecode: "x", cflag: 0, rawData: certBytes },
      { name: "frozen_entry_next", typecode: "s", cflag: 0, rawData: guardBytes },
      { name: "PYZ.pyz", typecode: "z", cflag: 0, rawData: pyz },
    ],
  }));

  const trustedMembers = [
    { member: "certifi/cacert.pem", size: certBytes.length, sha256: sha(certBytes), kind: "third-party-runtime", reason: "test ca bundle" },
    { member: "PYZ.pyz!tokenize", size: pyzModBytes.length, sha256: sha(pyzModBytes), kind: "third-party-runtime", reason: "test stdlib" },
    { member: "frozen_entry_next", size: guardBytes.length, sha256: sha(guardBytes), kind: "guard-denylist", reason: "test guard denylist" },
  ];
  const rules = baseRules({
    legacyDirectoryFragments: ["legacy_dir/old_sub"],
    requiredCoverage: [{ path: "bins", kind: "build-output" }],
    trustedRuntimeMembers: trustedMembers,
  });

  // 1) Exact match passes and records transparent classifications.
  const okReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(okReport.ok, true, JSON.stringify(okReport.blockingFindings));
  assert.ok((okReport.classifications["third-party-runtime"] ?? 0) >= 2);
  assert.ok((okReport.classifications["guard-denylist"] ?? 0) >= 1);

  // 2) Append 1 byte to certifi/cacert.pem or PYZ.pyz!tokenize -> SHA-256 mismatch -> MUST block.
  const tamperedCert = Buffer.concat([certBytes, Buffer.from("!", "utf8")]);
  const tamperedMod = Buffer.concat([pyzModBytes, Buffer.from("!", "latin1")]);
  writeFileSync(pyiBin, buildSyntheticPyInstaller({
    entries: [
      { name: "certifi/cacert.pem", typecode: "x", cflag: 0, rawData: tamperedCert },
      { name: "frozen_entry_next", typecode: "s", cflag: 0, rawData: guardBytes },
      { name: "PYZ.pyz", typecode: "z", cflag: 0, rawData: buildSyntheticPyz([{ name: "tokenize", ispkg: 0, rawBytes: tamperedMod }]) },
    ],
  }));
  const tamperedReport = verifyNextIndependence({ rules, root: fixture.repo });
  assert.equal(tamperedReport.ok, false);
  const locs = tamperedReport.blockingFindings.map((f) => f.location);
  assert.ok(locs.some((l) => l.includes("!certifi/cacert.pem")));
  assert.ok(locs.some((l) => l.includes("!PYZ.pyz!tokenize")));

  // 3) guard-denylist only downgrades legacy-path, never brand.
  const brandInGuard = Buffer.from("\x00legacy_dir/old_sub/\x00zzbrandalpha\x00", "latin1");
  writeFileSync(pyiBin, buildSyntheticPyInstaller({
    entries: [
      { name: "frozen_entry_next", typecode: "s", cflag: 0, rawData: brandInGuard },
    ],
  }));
  const brandGuardRules = baseRules({
    legacyDirectoryFragments: ["legacy_dir/old_sub"],
    requiredCoverage: [{ path: "bins", kind: "build-output" }],
    trustedRuntimeMembers: [
      { member: "frozen_entry_next", size: brandInGuard.length, sha256: sha(brandInGuard), kind: "guard-denylist", reason: "test guard" },
    ],
  });
  const brandGuardReport = verifyNextIndependence({ rules: brandGuardRules, root: fixture.repo });
  assert.equal(brandGuardReport.ok, false);
  assert.ok(brandGuardReport.blockingFindings.some((f) => f.category === "brand"));

  // 4) Schema validation rejects wildcards, unknown fields, and bad digests.
  assert.throws(() => validateTrustedRuntimeMembers([{ member: "*.pem", size: 1, sha256: "a".repeat(64), kind: "third-party-runtime", reason: "x" }]), RulesError);
  assert.throws(() => validateTrustedRuntimeMembers([{ member: "a.pem", size: 1, sha256: "short", kind: "third-party-runtime", reason: "x" }]), RulesError);
  assert.throws(() => validateTrustedRuntimeMembers([{ member: "a.pem", size: 1, sha256: "a".repeat(64), kind: "third-party-runtime", reason: "x", extra: 1 }]), RulesError);

  // 5) Manifest loader requires integrity digest when requireIntegrity=true.
  const manifestAbs = writeRel(fixture.repo, "manifest.json", JSON.stringify({ version: 1, members: trustedMembers }));
  const manifestSha = sha(readFileSync(manifestAbs));
  assert.throws(() => loadTrustedRuntimeManifest(manifestAbs, { requireIntegrity: true }), RulesError);
  assert.throws(() => loadTrustedRuntimeManifest(manifestAbs, { expectedSha256: "0".repeat(64), requireIntegrity: true }), RulesError);
  const loadedManifest = loadTrustedRuntimeManifest(manifestAbs, { expectedSha256: manifestSha, requireIntegrity: true });
  assert.equal(loadedManifest.integrityVerified, true);
  assert.equal(loadedManifest.members.length, 3);
});
