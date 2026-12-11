#!/usr/bin/env node
/**
 * Release Artifact Hardening & Anti-Leakage Gate (`artifact_guard.mjs`).
 *
 * Runs deterministic post-build checks on shipped client/desktop/web outputs (`dist/`,
 * `out/`, `release/`, binaries, `.wasm`, and Electron/Tauri project configs):
 * 1. Exposed `.map` source maps in production directories.
 * 2. Embedded signing private keys or live cloud API secrets in shipped bundles.
 * 3. Broken dynamic `import(<computed>)` specifiers caused by aggressive JS obfuscation
 *    (prevents white-screen startup crashes in Vite/Electron/Tauri bundles).
 * 4. Unstripped debug sections (`.debug_info`, `__DWARF`) in native/Wasm binaries.
 * 5. Missing Electron Fuses (`RunAsNode`, `EnableNodeCliInspectArguments`, ASAR integrity)
 *    when packaging an Electron desktop app.
 */

import fs from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set(["node_modules", ".venv", "venv", "__pycache__", ".pnpm-store"]);
const MAX_FILES = 800;
// Single desktop/backend release binaries and fat `.wasm` bundles weigh 10-55 MiB, while
// `.dmg`/`.iso` installer images exceed hundreds of MiB. Capping whole-file buffer reads at
// 64 MiB covers real executables and JS bundles without spiking Node heap memory.
const MAX_FILE_BYTES = 64 * 1024 * 1024;

// Detects runtime-computed dynamic imports broken by string-array splitting in JS obfuscators
// while ignoring valid literal imports `import("./chunk.js")` and webpack comments.
const BROKEN_DYNAMIC_IMPORT_RE = /\bimport\(\s*(?!["'`]|\/\*)/;

const SECRET_PATTERNS = [
  { id: "private_key_pem", re: /-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/ },
  { id: "aws_access_key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: "github_pat", re: /\bghp_[A-Za-z0-9]{30,}\b/ },
  { id: "stripe_live_secret", re: /\bsk_live_[A-Za-z0-9]{20,}\b/ },
  { id: "openai_project_secret", re: /\bsk-proj-[A-Za-z0-9_-]{20,}\b/ },
  { id: "leaked_signing_key_field", re: /"privateKeyB64"\s*:\s*"[A-Za-z0-9_-]{40,}"/ },
];

export function auditBuildArtifacts(targetDir, { projectRoot = "" } = {}) {
  const absTarget = path.resolve(targetDir);
  if (!fs.existsSync(absTarget)) {
    throw new Error(`target_not_found: ${absTarget}`);
  }
  const findings = [];
  let scannedFiles = 0;
  let jsBundlesChecked = 0;
  let binaryFilesChecked = 0;

  function inspectFile(filePath) {
    if (scannedFiles >= MAX_FILES) return;
    let st;
    try {
      st = fs.statSync(filePath);
    } catch {
      return;
    }
    if (!st.isFile() || st.size > MAX_FILE_BYTES) return;
    scannedFiles++;
    const rel = path.relative(absTarget, filePath).replace(/\\/g, "/") || path.basename(filePath);

    const baseLower = path.basename(filePath).toLowerCase();
    if ((baseLower === ".env" || baseLower.startsWith(".env.")) && ![".env.example", ".env.sample", ".env.template"].includes(baseLower)) {
      findings.push({
        severity: "high",
        code: "env_secret_file_exposed_in_release",
        path: rel,
        fix: "Remove plaintext `.env*` files from release artifacts and inject secrets only via encrypted runtime env/vault.",
      });
      return;
    }
    if (/\.(?:sql|bak|sqlite|sqlite3|dump)$/i.test(baseLower) || baseLower === "authority.secret.json") {
      findings.push({
        severity: "high",
        code: "sensitive_backup_or_vault_exposed_in_release",
        path: rel,
        fix: "Strip database dumps, backup files, and private signing vaults from published output directories.",
      });
      return;
    }
    if (/\.(?:m?js|cjs|css)\.map$/i.test(rel)) {
      findings.push({
        severity: "high",
        code: "sourcemap_exposed_in_release",
        path: rel,
        fix: "Disable production sourcemaps (`build.sourcemap: false`) or delete `.map` files from shipped client output.",
      });
      return;
    }

    let buf;
    try {
      buf = fs.readFileSync(filePath);
    } catch {
      return;
    }

    const isWasm = buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x61 && buf[2] === 0x73 && buf[3] === 0x6d;
    const isElf = buf.length >= 4 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46;
    const isMachO = buf.length >= 4 && (
      buf.readUInt32BE(0) === 0xfeedfacf ||
      buf.readUInt32LE(0) === 0xfeedfacf ||
      buf.readUInt32BE(0) === 0xcafebabe
    );

    if (isWasm || isElf || isMachO) {
      binaryFilesChecked++;
      if (buf.includes(Buffer.from(".debug_info")) || buf.includes(Buffer.from("__DWARF"))) {
        findings.push({
          severity: "medium",
          code: "unstripped_binary_debug_sections",
          path: rel,
          fix: "Enable `strip = true` in Cargo.toml `[profile.release]`, `-ldflags=\"-s -w\"` in Go, or run `strip` / `wasm-strip` on release binaries.",
        });
      }
    }

    // Text/JS bundle checks
    const sampleText = buf.subarray(0, Math.min(buf.length, 4 * 1024 * 1024)).toString("utf8");
    for (const pat of SECRET_PATTERNS) {
      if (pat.re.test(sampleText)) {
        findings.push({
          severity: "high",
          code: "hardcoded_secret_in_artifact",
          path: rel,
          detail: pat.id,
          fix: "Remove signing private keys and cloud secrets from client bundles; keep only the Ed25519 verifying public key on the client.",
        });
      }
    }

    if (/\.(?:m?js|cjs)$/i.test(rel)) {
      jsBundlesChecked++;
      if (BROKEN_DYNAMIC_IMPORT_RE.test(sampleText)) {
        findings.push({
          severity: "high",
          code: "computed_dynamic_import_crash_risk",
          path: rel,
          fix: "Obfuscator rewrote a dynamic `import(...)` specifier into a computed expression. Set `splitStrings: false` and add `reservedStrings: [\"\\\\.js$\", \"^\\\\./\", \"^assets/\"]`.",
        });
      }
    }
    if (/\.html?$/i.test(rel)) {
      const lowerHtml = sampleText.toLowerCase();
      if (lowerHtml.includes("<script") && lowerHtml.includes('src="http://') &&
          !lowerHtml.includes('src="http://127.0.0.1') && !lowerHtml.includes('src="http://localhost')) {
        findings.push({
          severity: "high",
          code: "insecure_external_http_script_in_html",
          path: rel,
          fix: "Remove cleartext `http://` external scripts or host/pin scripts over HTTPS with SRI.",
        });
      }
    }
  }

  function walk(cur) {
    if (scannedFiles >= MAX_FILES) return;
    const st = fs.statSync(cur);
    if (st.isFile()) {
      inspectFile(cur);
      return;
    }
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      if (scannedFiles >= MAX_FILES) break;
      if (entry.isDirectory()) {
        if (entry.name === ".git") {
          findings.push({
            severity: "high",
            code: "vcs_dir_exposed_in_release",
            path: path.relative(absTarget, path.join(cur, entry.name)).replace(/\\/g, "/"),
            fix: "Never ship `.git/` inside release or web-root directories.",
          });
        } else if (entry.name === "armor-vault") {
          findings.push({
            severity: "high",
            code: "armor_vault_exposed_in_release",
            path: path.relative(absTarget, path.join(cur, entry.name)).replace(/\\/g, "/"),
            fix: "Keep `.openlumind/armor-vault/` strictly on the developer machine; never package it.",
          });
        } else if (!SKIP_DIRS.has(entry.name)) {
          walk(path.join(cur, entry.name));
        }
      } else if (entry.isFile()) {
        inspectFile(path.join(cur, entry.name));
      }
    }
  }

  walk(absTarget);

  // Optional project-level Electron Fuses check when packaging an Electron desktop app
  const rootDir = projectRoot ? path.resolve(projectRoot) : "";
  if (rootDir && fs.existsSync(path.join(rootDir, "package.json"))) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, "package.json"), "utf8"));
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      if (deps.electron) {
        const rootFiles = fs.readdirSync(rootDir).filter((f) => /\.(?:m?js|cjs|ts|json|ya?ml)$/i.test(f));
        const configConcat = rootFiles
          .map((f) => {
            try { return fs.readFileSync(path.join(rootDir, f), "utf8"); } catch { return ""; }
          })
          .join("\n");
        if (!/flipFuses|@electron\/fuses|asarIntegrity/i.test(configConcat)) {
          findings.push({
            severity: "medium",
            code: "electron_fuses_not_configured",
            path: "package.json",
            fix: "Configure `@electron/fuses` to disable `RunAsNode` and `EnableNodeCliInspectArguments` and enable `EnableEmbeddedAsarIntegrityValidation`.",
          });
        }
      }
    } catch {}
  }

  const blocking = findings.filter((f) => f.severity === "high" || f.severity === "medium");
  return {
    target: absTarget,
    scannedFiles,
    jsBundlesChecked,
    binaryFilesChecked,
    passed: blocking.length === 0,
    findings,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const target = argv.find((a) => !a.startsWith("--")) || "dist";
  const rootIdx = argv.indexOf("--project-root");
  const projectRoot = rootIdx >= 0 ? argv[rootIdx + 1] : "";
  try {
    const report = auditBuildArtifacts(target, { projectRoot });
    console.log(JSON.stringify(report, null, 2));
    process.exit(report.passed ? 0 : 1);
  } catch (err) {
    console.error(JSON.stringify({ passed: false, error: String(err?.message || err) }));
    process.exit(1);
  }
}
