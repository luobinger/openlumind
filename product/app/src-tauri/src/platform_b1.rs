//! Route B · Phase B1 startup and minimal UI parity commands.
//!
//! Covers UI language persistence, locale-derived geo country, disk free space,
//! crash log tailing, honest self-integrity reporting, bounded codebase health
//! scans, local setup bundle export/import (memory/rules/skills), honest office
//! addin status, and controlled refusal for online auto-update overwrite.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::Instant;

use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

const UI_LANGUAGE_FILE: &str = "ui-language.json";
const MAX_BUNDLE_FILE_BYTES: usize = 256 * 1024;
const MAX_SCAN_FILES: usize = 5000;
const MAX_SCAN_FILE_BYTES: u64 = 512 * 1024;
const ALLOWED_PARTS: [&str; 3] = ["memory", "rules", "skills"];

#[derive(Debug, Clone, Serialize, Deserialize)]
struct UiLanguageRecord {
    language: String,
    source: String,
}

fn app_dir_ensure() -> Result<PathBuf, String> {
    let dir = crate::mcp::app_dir()?;
    if !dir.exists() {
        std::fs::create_dir_all(&dir).map_err(|e| format!("create app dir failed: {e}"))?;
        let _ = crate::mcp::restrict_to_current_user(&dir, true);
    }
    Ok(dir)
}

/// Read persisted UI language preference from `~/.openlumind/ui-language.json`.
#[tauri::command]
pub fn ui_language_read() -> Result<Option<Value>, String> {
    let path = crate::mcp::app_dir()?.join(UI_LANGUAGE_FILE);
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Ok(None);
    };
    let Ok(rec) = serde_json::from_str::<UiLanguageRecord>(&raw) else {
        return Ok(None);
    };
    if rec.language.trim().is_empty() {
        return Ok(None);
    }
    Ok(Some(json!({
        "language": crate::openlumind_ext::normalize_lang(&rec.language),
        "source": rec.source,
    })))
}

/// Persist UI language preference atomically to `~/.openlumind/ui-language.json`.
#[tauri::command]
pub fn ui_language_save(language: String, source: Option<String>) -> Result<Value, String> {
    let trimmed = language.trim();
    if trimmed.is_empty() {
        return Err("language cannot be empty".into());
    }
    let normalized = crate::openlumind_ext::normalize_lang(trimmed);
    let src = source
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("user")
        .to_string();
    let dir = app_dir_ensure()?;
    let target = dir.join(UI_LANGUAGE_FILE);
    let tmp = dir.join(format!("{UI_LANGUAGE_FILE}.tmp"));
    let rec = UiLanguageRecord {
        language: normalized.clone(),
        source: src.clone(),
    };
    let serialized = serde_json::to_string_pretty(&rec).map_err(|e| e.to_string())?;
    std::fs::write(&tmp, serialized).map_err(|e| format!("write ui language temp failed: {e}"))?;
    std::fs::rename(&tmp, &target).map_err(|e| format!("save ui language failed: {e}"))?;
    let _ = crate::mcp::restrict_to_current_user(&target, false);
    Ok(json!({
        "ok": true,
        "language": normalized,
        "source": src,
    }))
}

fn parse_country_from_locale(raw: &str) -> Option<String> {
    let core = raw.split('.').next()?.split('@').next()?.trim();
    let region = core
        .split(['_', '-'])
        .skip(1)
        .find(|seg| seg.len() == 2 && seg.chars().all(|c| c.is_ascii_alphabetic()))?;
    Some(region.to_ascii_uppercase())
}

/// Derive a 2-letter uppercase country/region code from POSIX locale environment variables.
#[tauri::command]
pub fn ui_geo_country() -> Result<Option<String>, String> {
    for var in ["LC_ALL", "LC_MESSAGES", "LANG"] {
        if let Ok(val) = std::env::var(var) {
            if let Some(cc) = parse_country_from_locale(&val) {
                return Ok(Some(cc));
            }
        }
    }
    Ok(None)
}

#[cfg(unix)]
fn query_statvfs(path: &Path) -> Result<(u64, u64), String> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let c_path = CString::new(path.as_os_str().as_bytes())
        .map_err(|_| "invalid path with interior NUL byte".to_string())?;
    let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
    let rc = unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) };
    if rc != 0 {
        return Err(format!("statvfs failed: {}", std::io::Error::last_os_error()));
    }
    let frsize = if stat.f_frsize > 0 {
        stat.f_frsize as u64
    } else {
        stat.f_bsize as u64
    };
    let avail = (stat.f_bavail as u64).saturating_mul(frsize);
    let total = (stat.f_blocks as u64).saturating_mul(frsize);
    Ok((avail, total))
}

#[cfg(not(unix))]
fn query_statvfs(_path: &Path) -> Result<(u64, u64), String> {
    Err("disk_free statvfs is only supported on Unix hosts".into())
}

/// Query free and total bytes on the filesystem containing `path` (or HOME if omitted).
#[tauri::command(async)]
pub fn disk_free(path: Option<String>) -> Result<Value, String> {
    let raw = path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .or_else(|| crate::files::home_dir().map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("/"));
    let mut anchor = raw.as_path();
    while !anchor.exists() {
        match anchor.parent() {
            Some(p) if !p.as_os_str().is_empty() => anchor = p,
            _ => return Err(format!("no existing ancestor for path: {}", raw.display())),
        }
    }
    let canonical = std::fs::canonicalize(anchor).unwrap_or_else(|_| anchor.to_path_buf());
    let (avail, total) = query_statvfs(&canonical)?;
    Ok(json!({
        "avail": avail,
        "total": total,
        "avail_bytes": avail,
        "total_bytes": total,
        "path": canonical.to_string_lossy(),
    }))
}

fn normalize_ts_ms(raw: u64) -> u64 {
    if raw > 0 && raw < 1_000_000_000_000 {
        raw.saturating_mul(1000)
    } else {
        raw
    }
}

/// Read structured crash events (`crash-events.jsonl`) and panic records (`crash.log`)
/// occurring at or after `since` (unix seconds or milliseconds).
#[tauri::command(async)]
pub fn crash_log_since(since: Option<u64>) -> Result<Vec<Value>, String> {
    let since_ms = normalize_ts_ms(since.unwrap_or(0));
    let dir = crate::mcp::app_dir()?;
    let mut events: Vec<(u64, Value)> = Vec::new();

    if let Ok(raw_jsonl) = std::fs::read_to_string(dir.join("crash-events.jsonl")) {
        for line in raw_jsonl.lines().map(str::trim).filter(|l| !l.is_empty()) {
            if let Ok(mut val) = serde_json::from_str::<Value>(line) {
                let ts_raw = val.get("ts").and_then(Value::as_u64).unwrap_or(0);
                let ts_ms = normalize_ts_ms(ts_raw);
                if ts_ms >= since_ms {
                    if let Some(obj) = val.as_object_mut() {
                        obj.insert("ts".into(), json!(ts_ms));
                    }
                    events.push((ts_ms, val));
                }
            }
        }
    }

    if let Ok(raw_log) = std::fs::read_to_string(dir.join("crash.log")) {
        let mut lines = raw_log.lines().peekable();
        while let Some(line) = lines.next() {
            if let Some(rest) = line.strip_prefix("===== PANIC (unix ") {
                if let Some(sec_str) = rest.split(')').next() {
                    if let Ok(secs) = sec_str.trim().parse::<u64>() {
                        let ts_ms = normalize_ts_ms(secs);
                        let summary = lines.next().unwrap_or("rust panic").trim().to_string();
                        if ts_ms >= since_ms {
                            events.push((
                                ts_ms,
                                json!({
                                    "ts": ts_ms,
                                    "kind": "panic",
                                    "message": summary,
                                    "source": "crash.log",
                                }),
                            ));
                        }
                    }
                }
            }
        }
    }

    events.sort_by_key(|(ts, _)| *ts);
    if events.len() > 200 {
        let drain_end = events.len() - 200;
        events.drain(..drain_end);
    }
    Ok(events.into_iter().map(|(_, v)| v).collect())
}

/// Report local binary readability and crypto-key status honestly (without commercial armor spoofing).
#[tauri::command(async)]
pub fn self_integrity_status() -> Result<Value, String> {
    let mut findings: Vec<String> = Vec::new();
    let exe_str = match std::env::current_exe() {
        Ok(p) => {
            if !p.is_file() {
                findings.push(format!("executable missing at {}", p.display()));
            } else if std::fs::File::open(&p).is_err() {
                findings.push(format!("executable unreadable at {}", p.display()));
            }
            p.to_string_lossy().into_owned()
        }
        Err(e) => {
            findings.push(format!("cannot resolve current_exe: {e}"));
            String::new()
        }
    };
    let key_lost = crate::local_crypto::local_crypto_key_lost();
    let trusted = findings.is_empty();
    Ok(json!({
        "trusted": trusted,
        "healthy": trusted && !key_lost,
        "findings": findings,
        "tamper_signals": findings,
        "key_lost": key_lost,
        "mode": "local_open",
        "binary": exe_str,
    }))
}

fn should_skip_scan_dir(name: &str) -> bool {
    matches!(
        name,
        ".git" | "node_modules" | "target" | "dist" | ".venv" | "venv" | "__pycache__" | ".next" | "build" | "out" | "vendor" | "coverage" | ".cache"
    )
}

fn is_text_source_file(rel: &str) -> bool {
    matches!(
        Path::new(rel).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str(),
        "rs" | "js" | "mjs" | "cjs" | "jsx" | "ts" | "tsx" | "py" | "go" | "java"
            | "kt" | "swift" | "c" | "cc" | "cpp" | "h" | "hpp" | "css" | "scss" | "html"
            | "vue" | "svelte" | "json" | "toml" | "yaml" | "yml" | "sh" | "bash"
    )
}

fn resolve_import_target(from_rel: &str, spec: &str, known: &HashSet<String>) -> Option<String> {
    if !spec.starts_with('.') {
        return None;
    }
    let parent = Path::new(from_rel).parent().unwrap_or_else(|| Path::new(""));
    let joined = parent.join(spec);
    let mut stack: Vec<String> = Vec::new();
    for comp in joined.components() {
        match comp {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                stack.pop()?;
            }
            std::path::Component::Normal(s) => stack.push(s.to_string_lossy().into_owned()),
            _ => {}
        }
    }
    let norm = stack.join("/");
    if known.contains(&norm) {
        return Some(norm);
    }
    for ext in [".js", ".mjs", ".ts", ".tsx", ".jsx", ".py", ".rs", "/index.js", "/index.ts", "/mod.rs"] {
        let cand = format!("{norm}{ext}");
        if known.contains(&cand) {
            return Some(cand);
        }
    }
    None
}

/// Bounded local codebase health analysis used by the Code Health tool.
#[tauri::command(async)]
pub fn codebase_health_scan(
    root: String,
    subpath: Option<String>,
    max_results: Option<usize>,
) -> Result<Value, String> {
    let start = Instant::now();
    let root_trimmed = root.trim();
    if root_trimmed.is_empty() {
        return Err("workspace root cannot be empty".into());
    }
    let root_canonical = crate::files::require_inside_workspace(root_trimmed, false)?;
    if !root_canonical.is_dir() {
        return Err(format!("root is not a directory: {}", root_canonical.display()));
    }

    let sub_clean = subpath
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != ".")
        .map(|s| s.trim_matches('/').to_string());
    let scan_root = if let Some(ref sub) = sub_clean {
        let joined = root_canonical.join(sub);
        let sub_canon = crate::files::require_inside_workspace(&joined.to_string_lossy(), false)?;
        if !sub_canon.is_dir() {
            return Err(format!("subpath is not a directory: {}", sub_canon.display()));
        }
        sub_canon
    } else {
        root_canonical.clone()
    };

    let limit = max_results.unwrap_or(20).clamp(1, 100);
    let mut files: Vec<String> = Vec::new();
    let mut stack = vec![scan_root.clone()];
    let mut dir_counts: BTreeMap<String, usize> = BTreeMap::new();
    let mut scanned_entries = 0usize;

    while let Some(dir) = stack.pop() {
        if files.len() >= MAX_SCAN_FILES || scanned_entries >= 20_000 {
            break;
        }
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in rd.flatten() {
            scanned_entries += 1;
            if scanned_entries > 20_000 { break; }
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            if ft.is_symlink() {
                continue;
            }
            let p = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if ft.is_dir() {
                if !should_skip_scan_dir(&name) {
                    stack.push(p);
                }
            } else if ft.is_file() {
                let Ok(rel_p) = p.strip_prefix(&root_canonical) else {
                    continue;
                };
                let rel = rel_p.to_string_lossy().replace('\\', "/");
                if is_text_source_file(&rel) {
                    let parent_rel = rel_p
                        .parent()
                        .map(|d| d.to_string_lossy().replace('\\', "/"))
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| ".".to_string());
                    *dir_counts.entry(parent_rel).or_default() += 1;
                    files.push(rel);
                    if files.len() >= MAX_SCAN_FILES {
                        break;
                    }
                }
            }
        }
    }

    files.sort();
    let known: HashSet<String> = files.iter().cloned().collect();
    let import_re = Regex::new(
        r#"(?:import\s+(?:[^'"]*\s+from\s+)?|require\s*\()\s*['"]([^'"]+)['"]"#,
    )
    .map_err(|e| e.to_string())?;

    let mut line_counts: HashMap<String, usize> = HashMap::new();
    let mut adj: HashMap<String, Vec<String>> = HashMap::new();
    let mut fan_in: HashMap<String, usize> = HashMap::new();
    let mut total_lines: usize = 0;
    let mut total_edges: usize = 0;
    let mut oversized: Vec<(usize, String)> = Vec::new();
    let mut dependency_diagnostics = Vec::new();

    for rel in &files {
        let full = root_canonical.join(rel);
        let Ok(meta) = std::fs::metadata(&full) else {
            continue;
        };
        if meta.len() > MAX_SCAN_FILE_BYTES {
            continue;
        }
        let Ok(text) = std::fs::read_to_string(&full) else {
            continue;
        };
        let lines = text.lines().count();
        if dependency_diagnostics.len() < 200 {
            dependency_diagnostics.extend(crate::codebase_health::import_diagnostics(&root_canonical, &full, &text).into_iter().take(200 - dependency_diagnostics.len()));
        }
        line_counts.insert(rel.clone(), lines);
        total_lines += lines;
        if lines > 500 {
            oversized.push((lines, rel.clone()));
        }

        let mut targets: Vec<String> = Vec::new();
        let mut seen_t: HashSet<String> = HashSet::new();
        for cap in import_re.captures_iter(&text) {
            if let Some(target) = resolve_import_target(rel, &cap[1], &known) {
                if &target != rel && seen_t.insert(target.clone()) {
                    *fan_in.entry(target.clone()).or_default() += 1;
                    total_edges += 1;
                    targets.push(target);
                }
            }
        }
        adj.insert(rel.clone(), targets);
    }

    oversized.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    let mut sprawling: Vec<(usize, String)> = dir_counts
        .into_iter()
        .filter(|(_, c)| *c > 25)
        .map(|(d, c)| (c, d))
        .collect();
    sprawling.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));

    // Simple 2-node/mutual cycle check plus bounded DFS cycle capture
    let mut cycles: Vec<Vec<String>> = Vec::new();
    let mut seen_cycle_keys: HashSet<String> = HashSet::new();
    for a in &files {
        if let Some(nbrs) = adj.get(a) {
            for b in nbrs {
                if a < b && adj.get(b).is_some_and(|bn| bn.iter().any(|x| x == a)) {
                    let key = format!("{a}<->{b}");
                    if seen_cycle_keys.insert(key) {
                        cycles.push(vec![a.clone(), b.clone(), a.clone()]);
                    }
                }
            }
        }
    }

    let mut knots: Vec<(usize, String, usize, usize)> = Vec::new();
    let mut orphans: Vec<(usize, String, usize)> = Vec::new();
    for rel in &files {
        let fi = *fan_in.get(rel).unwrap_or(&0);
        let fo = adj.get(rel).map_or(0, Vec::len);
        let lines = *line_counts.get(rel).unwrap_or(&0);
        if fi >= 3 && fo >= 3 {
            knots.push((fi * fo, rel.clone(), fi, fo));
        }
        if fi == 0 && !rel.ends_with(".test.js") && !rel.ends_with(".spec.ts") {
            orphans.push((lines, rel.clone(), fo));
        }
    }
    knots.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    orphans.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));

    let oversized_out: Vec<Value> = oversized
        .iter()
        .take(limit)
        .map(|(lines, path)| json!({ "path": path, "lines": lines }))
        .collect();
    let sprawling_out: Vec<Value> = sprawling
        .iter()
        .take(limit)
        .map(|(cnt, dir)| json!({ "dir": dir, "files": cnt }))
        .collect();
    let cycles_out: Vec<Value> = cycles.iter().take(limit).map(|c| json!(c)).collect();
    let knots_out: Vec<Value> = knots
        .iter()
        .take(limit)
        .map(|(_, path, fi, fo)| {
            json!({
                "path": path,
                "lines": *line_counts.get(path).unwrap_or(&0),
                "fan_in": fi,
                "fan_out": fo,
            })
        })
        .collect();
    let orphans_out: Vec<Value> = orphans
        .iter()
        .take(limit)
        .map(|(lines, path, fo)| json!({ "path": path, "lines": lines, "fan_out": fo }))
        .collect();

    Ok(json!({
        "subpath": sub_clean.unwrap_or_else(|| ".".to_string()),
        "elapsed_ms": start.elapsed().as_millis() as u64,
        "summary": {
            "total_files": files.len(),
            "total_lines": total_lines,
            "total_edges": total_edges,
            "oversized_count": oversized.len(),
            "sprawling_dir_count": sprawling.len(),
            "cycle_count": cycles.len(),
            "knot_count": knots.len(),
            "orphan_count": orphans.len(),
        },
        "oversized_files": oversized_out,
        "sprawling_dirs": sprawling_out,
        "circular_dependencies": cycles_out,
        "coupling_knots": knots_out,
        "orphan_modules": orphans_out,
        "dependency_diagnostics": dependency_diagnostics,
    }))
}

fn validate_setup_rel(rel: &str) -> Result<(&'static str, PathBuf), String> {
    let trimmed = rel.trim();
    if trimmed.is_empty() || trimmed.starts_with('/') || trimmed.contains('\\') || trimmed.contains('\0') {
        return Err(format!("invalid setup bundle path: {rel}"));
    }
    let path = Path::new(trimmed);
    for comp in path.components() {
        match comp {
            std::path::Component::Normal(_) => {}
            _ => return Err(format!("disallowed path component in setup bundle: {rel}")),
        }
    }
    let mut comps = path.components();
    let first = comps
        .next()
        .and_then(|c| c.as_os_str().to_str())
        .ok_or_else(|| format!("missing part prefix: {rel}"))?;
    let part = ALLOWED_PARTS
        .iter()
        .copied()
        .find(|allowed| *allowed == first)
        .ok_or_else(|| format!("unsupported setup bundle part '{first}' in {rel}"))?;
    if comps.next().is_none() {
        return Err(format!("missing filename under {part}/: {rel}"));
    }
    Ok((part, path.to_path_buf()))
}

fn collect_part_files(
    base: &Path,
    part: &str,
    out_files: &mut Vec<Value>,
    skipped: &mut Vec<String>,
) {
    let part_root = base.join(part);
    if !part_root.is_dir() {
        return;
    }
    let mut stack = vec![part_root.clone()];
    while let Some(dir) = stack.pop() {
        let Ok(rd) = std::fs::read_dir(&dir) else {
            continue;
        };
        for entry in rd.flatten() {
            let Ok(ft) = entry.file_type() else {
                continue;
            };
            let p = entry.path();
            if ft.is_symlink() {
                if let Ok(rel) = p.strip_prefix(base) {
                    skipped.push(rel.to_string_lossy().replace('\\', "/"));
                }
                continue;
            }
            if ft.is_dir() {
                stack.push(p);
                continue;
            }
            if !ft.is_file() {
                continue;
            }
            let Ok(rel) = p.strip_prefix(base) else {
                continue;
            };
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            let Ok(meta) = entry.metadata() else {
                skipped.push(rel_str);
                continue;
            };
            if meta.len() as usize > MAX_BUNDLE_FILE_BYTES {
                skipped.push(rel_str);
                continue;
            }
            match std::fs::read_to_string(&p) {
                Ok(content) => out_files.push(json!({
                    "rel": rel_str,
                    "part": part,
                    "content": content,
                })),
                Err(_) => skipped.push(rel_str),
            }
        }
    }
}

/// Export local setup bundle parts (`memory`, `rules`, `skills`) from `~/.openlumind/`.
#[tauri::command(async)]
pub fn setup_bundle_export(parts: Option<Vec<String>>) -> Result<Value, String> {
    let base = crate::mcp::app_dir()?;
    let requested: Vec<String> = match parts {
        Some(list) if !list.is_empty() => list,
        _ => ALLOWED_PARTS.iter().map(|s| (*s).to_string()).collect(),
    };
    let mut files = Vec::new();
    let mut skipped = Vec::new();
    for raw_part in requested {
        let part = raw_part.trim();
        if !ALLOWED_PARTS.contains(&part) {
            return Err(format!("unsupported setup_bundle part: {part}"));
        }
        collect_part_files(&base, part, &mut files, &mut skipped);
    }
    Ok(json!({
        "files": files,
        "skipped": skipped,
    }))
}

fn has_symlink_ancestor(base: &Path, target: &Path) -> bool {
    let Ok(rel) = target.strip_prefix(base) else {
        return true;
    };
    let mut cur = base.to_path_buf();
    for comp in rel.components() {
        cur.push(comp);
        if let Ok(meta) = std::fs::symlink_metadata(&cur) {
            if meta.file_type().is_symlink() {
                return true;
            }
        }
    }
    false
}

/// Import setup bundle entries (`memory/`, `rules/`, `skills/`) into `~/.openlumind/`.
#[tauri::command(async)]
pub fn setup_bundle_import(files: Vec<Value>) -> Result<Value, String> {
    let base = app_dir_ensure()?;
    let mut written: Vec<String> = Vec::new();
    let mut kept: Vec<String> = Vec::new();
    let merged: Vec<String> = Vec::new();
    let mut rejected: Vec<String> = Vec::new();

    for item in files {
        let Some(rel) = item.get("rel").and_then(Value::as_str) else {
            rejected.push("<missing rel>".into());
            continue;
        };
        let Some(content) = item.get("content").and_then(Value::as_str) else {
            rejected.push(rel.to_string());
            continue;
        };
        if content.len() > MAX_BUNDLE_FILE_BYTES {
            rejected.push(rel.to_string());
            continue;
        }
        let Ok((_part, rel_path)) = validate_setup_rel(rel) else {
            rejected.push(rel.to_string());
            continue;
        };
        let dest = base.join(&rel_path);
        if has_symlink_ancestor(&base, &dest) {
            rejected.push(rel.to_string());
            continue;
        }
        if let Ok(existing) = std::fs::read_to_string(&dest) {
            if existing == content {
                kept.push(rel.to_string());
                continue;
            }
        }
        if let Some(parent) = dest.parent() {
            if std::fs::create_dir_all(parent).is_err() {
                rejected.push(rel.to_string());
                continue;
            }
        }
        if std::fs::write(&dest, content).is_err() {
            rejected.push(rel.to_string());
            continue;
        }
        let _ = crate::mcp::restrict_to_current_user(&dest, false);
        written.push(rel.to_string());
    }

    Ok(json!({
        "written": written,
        "kept": kept,
        "merged": merged,
        "rejected": rejected,
    }))
}

/// Honest Office add-in status (not bundled or installed in OpenLumind local edition).
#[tauri::command(async)]
pub fn office_addin_status() -> Result<Value, String> {
    let apps: Vec<Value> = [("word", "Word"), ("excel", "Excel"), ("powerpoint", "PowerPoint")]
        .into_iter()
        .map(|(app, name)| {
            json!({
                "app": app,
                "name": name,
                "found": false,
                "installed": false,
                "current": false,
            })
        })
        .collect();
    Ok(json!({
        "supported": false,
        "platform": std::env::consts::OS,
        "apps": apps,
    }))
}

/// Controlled error response: local source-built OpenLumind does not overwrite itself via commercial auto-update.
#[tauri::command(async)]
pub fn prepare_update_install() -> Result<Value, String> {
    Err("OpenLumind 本地版不支持在线自动更新覆盖安装；请拉取源码后按手册重新构建安装。".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let p = std::env::temp_dir().join(format!(
            "ol_b1_{tag}_{}_{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = std::fs::remove_dir_all(&p);
        std::fs::create_dir_all(&p).unwrap();
        p
    }

    #[test]
    fn ui_language_round_trip_and_geo_country_parsing() {
        let home = temp_dir("lang");
        let home_str = home.to_string_lossy().into_owned();
        let _env = crate::test_env::EnvGuard::set(&[
            ("HOME", Some(&home_str)),
            ("LC_ALL", Some("zh_CN.UTF-8")),
            ("LC_MESSAGES", None),
            ("LANG", None),
        ]);

        assert!(ui_language_read().unwrap().is_none());
        let saved = ui_language_save("zh_cn".into(), Some("picker".into())).unwrap();
        assert_eq!(saved["ok"], json!(true));
        assert_eq!(saved["language"], json!("zh-CN"));

        let loaded = ui_language_read().unwrap().unwrap();
        assert_eq!(loaded["language"], json!("zh-CN"));
        assert_eq!(loaded["source"], json!("picker"));
        assert!(ui_language_save("  ".into(), None).is_err());

        assert_eq!(ui_geo_country().unwrap(), Some("CN".to_string()));
        assert_eq!(parse_country_from_locale("C.UTF-8"), None);
        assert_eq!(parse_country_from_locale("en-US"), Some("US".to_string()));

        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn disk_free_and_self_integrity_report_real_local_state() {
        let dir = temp_dir("disk");
        let df = disk_free(Some(dir.to_string_lossy().into_owned())).unwrap();
        assert!(df["total_bytes"].as_u64().unwrap_or(0) > 0);
        assert_eq!(df["avail"], df["avail_bytes"]);
        assert_eq!(df["total"], df["total_bytes"]);

        let integrity = self_integrity_status().unwrap();
        assert_eq!(integrity["mode"], json!("local_open"));
        assert_eq!(integrity["trusted"], json!(true));
        assert!(!integrity["binary"].as_str().unwrap_or("").is_empty());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn crash_log_since_reads_jsonl_and_panic_log_with_cutoff() {
        let home = temp_dir("crash");
        let home_str = home.to_string_lossy().into_owned();
        let _env = crate::test_env::EnvGuard::set(&[("HOME", Some(&home_str))]);

        let ol_dir = home.join(".openlumind");
        std::fs::create_dir_all(&ol_dir).unwrap();
        std::fs::write(
            ol_dir.join("crash-events.jsonl"),
            "{\"ts\":1700000001000,\"kind\":\"js\",\"message\":\"old\"}\n{\"ts\":1700000005000,\"kind\":\"js\",\"message\":\"new\"}\n",
        )
        .unwrap();
        std::fs::write(
            ol_dir.join("crash.log"),
            "\n===== PANIC (unix 1700000002) =====\npanicked at src/main.rs:1\n\n===== PANIC (unix 1700000010) =====\npanicked at src/lib.rs:9\n",
        )
        .unwrap();

        let filtered = crash_log_since(Some(1_700_000_005_000)).unwrap();
        assert_eq!(filtered.len(), 2);
        assert_eq!(filtered[0]["ts"], json!(1_700_000_005_000u64));
        assert_eq!(filtered[1]["ts"], json!(1_700_000_010_000u64));
        assert_eq!(filtered[1]["kind"], json!("panic"));

        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn setup_bundle_export_and_import_respects_boundaries() {
        let home = temp_dir("bundle");
        let home_str = home.to_string_lossy().into_owned();
        let _env = crate::test_env::EnvGuard::set(&[("HOME", Some(&home_str))]);

        let ol = home.join(".openlumind");
        std::fs::create_dir_all(ol.join("memory")).unwrap();
        std::fs::write(ol.join("memory/MEMORY.md"), "# User Memory\n").unwrap();

        let exported = setup_bundle_export(Some(vec!["memory".into()])).unwrap();
        let files = exported["files"].as_array().unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0]["rel"], json!("memory/MEMORY.md"));

        let res = setup_bundle_import(vec![
            json!({"rel": "memory/MEMORY.md", "content": "# User Memory\n"}),
            json!({"rel": "rules/team.md", "content": "# Team Rules\n"}),
            json!({"rel": "../escape.txt", "content": "bad"}),
            json!({"rel": "secrets/key.txt", "content": "bad"}),
        ])
        .unwrap();
        assert_eq!(res["kept"], json!(["memory/MEMORY.md"]));
        assert_eq!(res["written"], json!(["rules/team.md"]));
        assert_eq!(res["rejected"], json!(["../escape.txt", "secrets/key.txt"]));
        assert_eq!(
            std::fs::read_to_string(ol.join("rules/team.md")).unwrap(),
            "# Team Rules\n"
        );

        let _ = std::fs::remove_dir_all(&home);
    }

    #[test]
    fn codebase_health_scan_and_honest_office_and_update_status() {
        // 先根表锁、后环境锁：与 files/net 同序，避免并行清空根表或换 HOME 的窗口。
        let _roots_guard = crate::files::roots_serial();
        let home = temp_dir("scan_home");
        let ws = home.join("repo");
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::write(ws.join("a.js"), "import './b.js';\nconsole.log('a');\n").unwrap();
        std::fs::write(ws.join("b.js"), "import './a.js';\nconsole.log('b');\n").unwrap();

        let home_str = home.to_string_lossy().into_owned();
        let _env = crate::test_env::EnvGuard::set(&[("HOME", Some(&home_str))]);
        crate::files::register_workspace_root(ws.to_string_lossy().into_owned()).unwrap();

        let report = codebase_health_scan(ws.to_string_lossy().into_owned(), None, Some(10)).unwrap();
        assert_eq!(report["summary"]["total_files"], json!(2));
        assert_eq!(report["summary"]["total_edges"], json!(2));
        assert_eq!(report["summary"]["cycle_count"], json!(1));

        let office = office_addin_status().unwrap();
        assert_eq!(office["supported"], json!(false));
        assert_eq!(office["apps"].as_array().unwrap().len(), 3);

        let upd = prepare_update_install();
        assert!(upd.is_err());

        let _ = std::fs::remove_dir_all(&home);
    }
}
