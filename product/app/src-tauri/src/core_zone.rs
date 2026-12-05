//! Core-Zone（核心区防外泄）后端支撑：路径规范化、内容行指纹同步与脏缓冲区吸收。
//!
//! 对齐 0.14.31 前端 `_coreZone` 模块的三条 IPC：
//! - `core_zone_realpath(path)`：返回规范化后的真实路径（含悬空软链解析），用于 `gate()` 防绕过。
//! - `core_zone_sync(root, patterns, have)`：按 `.gitignore` 规则扫描核心区路径，产出：
//!   1. `deny`：传给 `task_run_capture(coreDeny)` 的内核级禁读写路径清单；
//!   2. `files[].hashes`：与前端 `egt($ht(line))` 逐位一致的 53 位行指纹表。
//! - `core_zone_absorb(root, name, text)`：吸收编辑器里尚未落盘的核心区脏缓冲行指纹。

use ignore::gitignore::GitignoreBuilder;
use ignore::WalkBuilder;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

const MIN_NORM_UTF16_LEN: usize = 12;
const MAX_FILE_BYTES: u64 = 2 * 1024 * 1024;
const MAX_WALK_FILES: usize = 20_000;
const MAX_HASHES_PER_FILE: usize = 20_000;

/// 未落盘编辑器的核心区脏缓冲指纹：canonical_root -> (basename -> hashes)
static ABSORBED: LazyLock<Mutex<HashMap<String, HashMap<String, Vec<u64>>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 计算单行 53 位内容指纹，与前端 0.14.31 `egt($ht(line))` 逐位一致。
///
/// 规则：
/// - 剥离全部空白字符（`$ht`）；
/// - 剥离后 UTF-16 长度 `< 12`（`cE = 12`）不参与匹配，返回 `None`；
/// - 按 UTF-16 码元做双 32 位 MurmurHash3 风格混合，拼成 53 位安全整数。
pub fn line_fingerprint(line: &str) -> Option<u64> {
    let mut h1: u32 = 0xdead_beef;
    let mut h2: u32 = 0x41c6_ce57;
    let mut utf16_len: usize = 0;

    for ch in line.chars() {
        if ch.is_whitespace() {
            continue;
        }
        let mut buf = [0u16; 2];
        for unit in ch.encode_utf16(&mut buf).iter().copied() {
            let c = unit as u32;
            h1 = (h1 ^ c).wrapping_mul(0x9e37_79b1);
            h2 = (h2 ^ c).wrapping_mul(0x5f35_6495);
            utf16_len += 1;
        }
    }

    if utf16_len < MIN_NORM_UTF16_LEN {
        return None;
    }

    h1 = (h1 ^ (h1 >> 16)).wrapping_mul(0x85eb_ca6b)
        ^ (h2 ^ (h2 >> 13)).wrapping_mul(0xc2b2_ae35);
    h2 = (h2 ^ (h2 >> 16)).wrapping_mul(0x85eb_ca6b)
        ^ (h1 ^ (h1 >> 13)).wrapping_mul(0xc2b2_ae35);

    Some(4_294_967_296u64 * ((h2 & 0x1f_ffff) as u64) + (h1 as u64))
}

fn collect_text_hashes(text: &str) -> Vec<u64> {
    let mut seen = BTreeSet::new();
    let mut hashes = Vec::new();
    for line in text.lines() {
        if let Some(h) = line_fingerprint(line) {
            if seen.insert(h) {
                hashes.push(h);
                if hashes.len() >= MAX_HASHES_PER_FILE {
                    break;
                }
            }
        }
    }
    hashes
}

fn sandbox_mechanism() -> &'static str {
    if !crate::sandbox::available() {
        return "none";
    }
    #[cfg(target_os = "macos")]
    {
        "seatbelt"
    }
    #[cfg(target_os = "linux")]
    {
        "bubblewrap"
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        "none"
    }
}

fn canonical_root(root: &str) -> Result<PathBuf, String> {
    let trimmed = root.trim();
    if trimmed.is_empty() {
        return Err("core_zone: root 不能为空".into());
    }
    let path = Path::new(trimmed);
    let resolved = crate::files::resolve_path_with_dangling_symlinks(path, 0)?;
    if !resolved.is_dir() {
        return Err(format!("core_zone: root 不是目录：{}", resolved.display()));
    }
    Ok(resolved)
}

#[tauri::command]
pub fn core_zone_realpath(path: String) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    let resolved = crate::files::resolve_path_with_dangling_symlinks(Path::new(trimmed), 0)?;
    Ok(resolved.to_string_lossy().replace('\\', "/"))
}

#[tauri::command]
pub fn core_zone_absorb(root: String, name: String, text: String) -> Result<(), String> {
    let canon = canonical_root(&root)?;
    let key = canon.to_string_lossy().into_owned();
    let basename = name.trim();
    if basename.is_empty() {
        return Ok(());
    }
    let hashes = collect_text_hashes(&text);
    if let Ok(mut map) = ABSORBED.lock() {
        let per_root = map.entry(key).or_default();
        if hashes.is_empty() {
            per_root.remove(basename);
        } else {
            per_root.insert(basename.to_string(), hashes);
        }
    }
    Ok(())
}

#[tauri::command(async)]
pub fn core_zone_sync(
    root: String,
    patterns: Vec<String>,
    have: Option<String>,
) -> Result<Value, String> {
    let mechanism = sandbox_mechanism();
    let clean_patterns: Vec<String> = patterns
        .into_iter()
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty() && !p.starts_with('#'))
        .collect();

    if clean_patterns.is_empty() {
        if let Ok(canon) = canonical_root(&root) {
            if let Ok(mut map) = ABSORBED.lock() {
                map.remove(&canon.to_string_lossy().into_owned());
            }
        }
        return Ok(json!({
            "unchanged": false,
            "mechanism": mechanism,
            "version": "empty",
            "rels": [],
            "deny": [],
            "tooBig": [],
            "lines": 0,
            "files": [],
        }));
    }

    let canon = canonical_root(&root)?;
    let root_key = canon.to_string_lossy().into_owned();

    let mut gb = GitignoreBuilder::new(&canon);
    for pat in &clean_patterns {
        gb.add_line(None, pat)
            .map_err(|e| format!("core_zone: 无效路径规则 '{pat}': {e}"))?;
    }
    let matcher = gb
        .build()
        .map_err(|e| format!("core_zone: 构建规则失败: {e}"))?;

    let mut rels: Vec<String> = Vec::new();
    let mut deny_set: BTreeSet<String> = BTreeSet::new();
    let mut too_big: Vec<String> = Vec::new();
    let mut by_name: BTreeMap<String, BTreeSet<u64>> = BTreeMap::new();

    let mut walker = WalkBuilder::new(&canon);
    walker
        .standard_filters(false)
        .hidden(false)
        .max_depth(Some(20))
        .filter_entry(|entry| {
            if entry.depth() == 0 {
                return true;
            }
            let name = entry.file_name().to_string_lossy();
            !matches!(name.as_ref(), ".git" | "node_modules" | "target")
        });

    let mut visited = 0usize;
    for entry in walker.build().flatten() {
        if entry.depth() == 0 {
            continue;
        }
        visited += 1;
        if visited > MAX_WALK_FILES {
            break;
        }
        let path = entry.path();
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        let matched = matcher
            .matched_path_or_any_parents(path, is_dir)
            .is_ignore();
        if !matched {
            continue;
        }
        let Ok(rel_path) = path.strip_prefix(&canon) else {
            continue;
        };
        let rel_str = rel_path.to_string_lossy().replace('\\', "/");
        if rel_str.is_empty() {
            continue;
        }
        let abs_str = std::fs::canonicalize(path)
            .unwrap_or_else(|_| path.to_path_buf())
            .to_string_lossy()
            .into_owned();
        deny_set.insert(abs_str);
        if is_dir {
            rels.push(format!("{rel_str}/"));
            continue;
        }
        rels.push(rel_str.clone());

        let meta = match std::fs::metadata(path) {
            Ok(m) => m,
            Err(_) => continue,
        };
        if meta.len() > MAX_FILE_BYTES {
            too_big.push(rel_str);
            continue;
        }
        let Ok(bytes) = std::fs::read(path) else {
            continue;
        };
        // 跳过含 NUL 的二进制文件，但路径仍在 `deny` 里受内核禁读保护。
        if bytes.iter().take(8192).any(|&b| b == 0) {
            continue;
        }
        let text = String::from_utf8_lossy(&bytes);
        let hashes = collect_text_hashes(&text);
        if !hashes.is_empty() {
            let basename = path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| rel_str.clone());
            by_name.entry(basename).or_default().extend(hashes);
        }
    }

    // 合并编辑器尚未落盘的脏缓冲行指纹
    if let Ok(map) = ABSORBED.lock() {
        if let Some(per_root) = map.get(&root_key) {
            for (name, hashes) in per_root {
                by_name
                    .entry(name.clone())
                    .or_default()
                    .extend(hashes.iter().copied());
            }
        }
    }

    rels.sort();
    rels.dedup();
    too_big.sort();
    too_big.dedup();
    let deny: Vec<String> = deny_set.into_iter().collect();

    let mut total_lines: usize = 0;
    let mut files_json: Vec<Value> = Vec::with_capacity(by_name.len());
    let mut hasher = Sha256::new();
    for r in &rels {
        hasher.update(r.as_bytes());
        hasher.update(b"\0");
    }
    for d in &deny {
        hasher.update(d.as_bytes());
        hasher.update(b"\0");
    }
    for (name, set) in by_name {
        let hashes: Vec<u64> = set.into_iter().collect();
        total_lines += hashes.len();
        hasher.update(name.as_bytes());
        hasher.update(b":");
        for &h in &hashes {
            hasher.update(h.to_le_bytes());
        }
        files_json.push(json!({ "name": name, "hashes": hashes }));
    }
    let version = format!("{:x}", hasher.finalize())[..16].to_string();

    if have.as_deref() == Some(version.as_str()) {
        return Ok(json!({
            "unchanged": true,
            "mechanism": mechanism,
            "version": version,
        }));
    }

    Ok(json!({
        "unchanged": false,
        "mechanism": mechanism,
        "version": version,
        "rels": rels,
        "deny": deny,
        "tooBig": too_big,
        "lines": total_lines,
        "files": files_json,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_fingerprint_skips_short_lines_and_ignores_whitespace() {
        assert_eq!(line_fingerprint("x = 1"), None);
        assert_eq!(line_fingerprint("def main():"), None); // 10 non-ws chars < 12
        let a = line_fingerprint("  const apiKey = \"SECRET_TOKEN_123\";").unwrap();
        let b = line_fingerprint("const\tapiKey=\"SECRET_TOKEN_123\";").unwrap();
        let c = line_fingerprint("export const apiKey = \"SECRET_TOKEN_123\";").unwrap();
        assert_eq!(a, b, "空白变化不能改变行指纹");
        assert_ne!(a, c, "非空白字符变化必须产生不同指纹");
        assert!(a <= (1u64 << 53), "指纹必须落在 JS 53 位安全整数范围内");
    }

    #[test]
    fn core_zone_sync_collects_hashes_deny_and_absorbed_buffers() {
        let root = std::env::temp_dir().join(format!("openlumind-cz-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(root.join("secret")).unwrap();
        std::fs::create_dir_all(root.join("public")).unwrap();
        std::fs::write(
            root.join("secret/algo.rs"),
            "fn main() {\n    let core_secret_value = 42;\n}\n",
        )
        .unwrap();
        std::fs::write(root.join("public/readme.md"), "public documentation line here\n").unwrap();

        let root_str = root.to_string_lossy().into_owned();
        let snap = core_zone_sync(root_str.clone(), vec!["secret/".into()], None).unwrap();
        assert_eq!(snap["unchanged"], false);
        let rels = snap["rels"].as_array().unwrap();
        assert!(rels.iter().any(|v| v.as_str() == Some("secret/algo.rs")));
        assert!(!rels.iter().any(|v| v.as_str() == Some("public/readme.md")));
        let deny = snap["deny"].as_array().unwrap();
        assert!(!deny.is_empty());
        assert_eq!(snap["lines"].as_u64(), Some(1));

        // 传入同一 version 应返回 unchanged=true
        let ver = snap["version"].as_str().unwrap().to_string();
        let same = core_zone_sync(root_str.clone(), vec!["secret/".into()], Some(ver)).unwrap();
        assert_eq!(same["unchanged"], true);

        // 吸收未落盘脏缓冲后 version 变化且包含新行指纹
        core_zone_absorb(
            root_str.clone(),
            "algo.rs".into(),
            "let unsaved_proprietary_formula = 9999;\n".into(),
        )
        .unwrap();
        let updated = core_zone_sync(root_str.clone(), vec!["secret/".into()], None).unwrap();
        assert_eq!(updated["lines"].as_u64(), Some(2));
        assert_ne!(updated["version"], snap["version"]);

        // 清空 patterns 应重置
        let cleared = core_zone_sync(root_str, vec![], None).unwrap();
        assert_eq!(cleared["lines"].as_u64(), Some(0));
        assert_eq!(cleared["deny"].as_array().unwrap().len(), 0);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn core_zone_realpath_resolves_symlinks() {
        let dir = std::env::temp_dir().join(format!("openlumind-czrp-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let real_file = dir.join("real.txt");
        std::fs::write(&real_file, "ok").unwrap();
        #[cfg(unix)]
        {
            let link = dir.join("alias.txt");
            std::os::unix::fs::symlink(&real_file, &link).unwrap();
            let resolved = core_zone_realpath(link.to_string_lossy().into_owned()).unwrap();
            let expected = std::fs::canonicalize(&real_file)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            assert_eq!(resolved, expected);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
