//! 浏览器扩展（解包目录）管理。
//! 以前的 browser.rs 只有 set_extension_dirs 一个内部入口，模型没有对应动作可调；
//! 这里补 browser_extensions 的 list / load / remove / clear，并按工作区边界校验路径、
//! 按会话隔离扩展目录、记录 LoadUnpacked 返回的真实 CDP 扩展 ID 以便 Uninstall 生效。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

use headless_chrome::protocol::cdp::Extensions::{LoadUnpacked, Uninstall};
use serde_json::{json, Value};

use super::{
    extension_dirs_for_scope, set_scope_extension_dirs, with_tab, BrowserState,
};

static LOADED_EXT_IDS: LazyLock<Mutex<HashMap<u64, HashMap<String, String>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

pub(crate) fn cleanup_scope(handle: u64) {
    if let Ok(mut map) = LOADED_EXT_IDS.lock() {
        map.remove(&handle);
    }
}

fn normalize_dir(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("扩展目录不能为空".into());
    }
    let safe = crate::files::require_inside_workspace(trimmed, false)?;
    if !safe.is_dir() {
        return Err(format!("扩展目录不存在：{}", safe.display()));
    }
    std::fs::canonicalize(&safe).map_err(|e| format!("解析扩展目录失败：{e}"))
}

fn manifest_info(dir: &Path) -> Result<Value, String> {
    let manifest_path = dir.join("manifest.json");
    let text = std::fs::read_to_string(&manifest_path)
        .map_err(|e| format!("读取 manifest.json 失败：{e}"))?;
    let value: Value = serde_json::from_str(&text)
        .map_err(|e| format!("manifest.json 不是合法 JSON：{e}"))?;
    if !value
        .get("name")
        .and_then(Value::as_str)
        .is_some_and(|s| !s.trim().is_empty())
    {
        return Err("manifest.json 缺 name".into());
    }
    Ok(json!({
        "name": value.get("name").and_then(Value::as_str).unwrap_or(""),
        "version": value.get("version").and_then(Value::as_str).unwrap_or(""),
        "manifestVersion": value.get("manifest_version").cloned().unwrap_or(Value::Null),
    }))
}

fn describe_dirs(dirs: &[String]) -> String {
    if dirs.is_empty() {
        return "没有配置浏览器插件目录。".into();
    }
    let mut lines = vec![format!("已配置插件目录 {} 个：", dirs.len())];
    for dir in dirs {
        let path = Path::new(dir);
        match manifest_info(path) {
            Ok(info) => lines.push(format!(
                "- {} · {} {}",
                info.get("name").and_then(Value::as_str).unwrap_or("?"),
                info.get("version").and_then(Value::as_str).unwrap_or(""),
                dir
            )),
            Err(e) => lines.push(format!("- {dir}（{e}）")),
        }
    }
    lines.push("提示：Chrome 137 起忽略启动参数加载扩展，Edge/Brave/Chromium 仍可加载；已配置目录在下次启动浏览器时生效。".into());
    lines.join("\n")
}

fn record_loaded_id(handle: u64, dir_text: &str, cdp_id: &str) {
    if let Ok(mut map) = LOADED_EXT_IDS.lock() {
        map.entry(handle)
            .or_default()
            .insert(dir_text.to_string(), cdp_id.to_string());
    }
}

fn take_loaded_ids_for_dirs(handle: u64, dirs: &[String]) -> Vec<String> {
    let Ok(mut map) = LOADED_EXT_IDS.lock() else {
        return Vec::new();
    };
    let Some(scope_map) = map.get_mut(&handle) else {
        return Vec::new();
    };
    let mut ids = Vec::new();
    for d in dirs {
        if let Some(id) = scope_map.remove(d) {
            ids.push(id);
        }
    }
    ids
}

fn take_all_loaded_ids(handle: u64) -> Vec<String> {
    let Ok(mut map) = LOADED_EXT_IDS.lock() else {
        return Vec::new();
    };
    map.remove(&handle)
        .map(|m| m.into_values().collect())
        .unwrap_or_default()
}

/// 浏览器插件管理：op=list/load/remove/clear。
#[tauri::command]
pub async fn browser_extensions(
    op: Option<String>,
    path: Option<String>,
    id: Option<String>,
    on: Option<Value>,
) -> Result<BrowserState, String> {
    let op = op.unwrap_or_else(|| "list".into()).trim().to_ascii_lowercase();
    let validated_load_dir = if matches!(op.as_str(), "load" | "add" | "install") {
        let raw = path
            .clone()
            .or_else(|| id.clone())
            .ok_or("load 需要 path（解包扩展目录）")?;
        let dir = normalize_dir(&raw)?;
        manifest_info(&dir)?;
        Some(dir.to_string_lossy().to_string())
    } else {
        None
    };

    let remove_needle = if matches!(op.as_str(), "remove" | "uninstall" | "unload") {
        Some(
            path.as_deref()
                .or(id.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("remove 需要 path 或 id")?
                .to_string(),
        )
    } else {
        None
    };

    if !matches!(
        op.as_str(),
        "list" | "ls" | "load" | "add" | "install" | "remove" | "uninstall" | "unload" | "clear" | "reset"
    ) {
        return Err(format!("extensions 不支持 op={op}（可用 list/load/remove/clear）"));
    }

    with_tab(on, move |tab, scope| {
        let handle = scope.handle;
        let mut out = match op.as_str() {
            "list" | "ls" => describe_dirs(&extension_dirs_for_scope(scope)),
            "load" | "add" | "install" => {
                let dir_text = validated_load_dir.clone().expect("validated above");
                let mut dirs = extension_dirs_for_scope(scope);
                if !dirs.iter().any(|d| d == &dir_text) {
                    dirs.push(dir_text.clone());
                    set_scope_extension_dirs(scope, Some(dirs));
                }
                let current = extension_dirs_for_scope(scope);
                let mut msg = format!("已登记插件目录：{dir_text}\n{}", describe_dirs(&current));
                match tab.call_method(LoadUnpacked {
                    path: dir_text.clone(),
                }) {
                    Ok(loaded) => {
                        record_loaded_id(handle, &dir_text, &loaded.id);
                        msg.push_str(&format!("\n当前浏览器已加载扩展 id={}", loaded.id));
                    }
                    Err(e) => msg.push_str(&format!(
                        "\n当前浏览器的调试接口未加载扩展（{e}）：已登记目录，改用 Edge/Brave/Chromium 或重启后生效。"
                    )),
                }
                msg
            }
            "remove" | "uninstall" | "unload" => {
                let needle = remove_needle.clone().expect("validated above");
                let canonical = normalize_dir(&needle)
                    .ok()
                    .map(|p| p.to_string_lossy().to_string());
                let matched_dir_by_cdp_id = LOADED_EXT_IDS
                    .lock()
                    .ok()
                    .and_then(|map| {
                        map.get(&handle).and_then(|m| {
                            m.iter()
                                .find(|(_, ext_id)| *ext_id == &needle)
                                .map(|(dir, _)| dir.clone())
                        })
                    });
                let mut dirs = extension_dirs_for_scope(scope);
                let mut removed_dirs: Vec<String> = Vec::new();
                dirs.retain(|d| {
                    let by_path = d == &needle
                        || canonical.as_deref() == Some(d.as_str())
                        || matched_dir_by_cdp_id.as_deref() == Some(d.as_str());
                    let by_name = manifest_info(Path::new(d))
                        .ok()
                        .and_then(|i| i.get("name").and_then(Value::as_str).map(str::to_string))
                        .is_some_and(|n| n == needle);
                    if by_path || by_name {
                        removed_dirs.push(d.clone());
                        false
                    } else {
                        true
                    }
                });
                let mut cdp_ids = take_loaded_ids_for_dirs(handle, &removed_dirs);
                if cdp_ids.is_empty()
                    && removed_dirs.is_empty()
                    && !needle.contains('/')
                    && !needle.contains('\\')
                    && !needle.starts_with('~')
                {
                    // 直接按加载返回的 CDP 扩展 ID 卸载（即使该目录未在登记列表中）。
                    cdp_ids.push(needle.clone());
                } else if removed_dirs.is_empty() {
                    return Err(format!("没有找到匹配的插件：{needle}"));
                }
                set_scope_extension_dirs(scope, Some(dirs));
                let mut msg = format!(
                    "已移除插件 {needle}。\n{}",
                    describe_dirs(&extension_dirs_for_scope(scope))
                );
                for cdp_id in cdp_ids {
                    if let Err(e) = tab.call_method(Uninstall { id: cdp_id }) {
                        msg.push_str(&format!("\n当前浏览器卸载扩展未成功：{e}"));
                    }
                }
                msg
            }
            "clear" | "reset" => {
                set_scope_extension_dirs(scope, Some(Vec::new()));
                let cdp_ids = take_all_loaded_ids(handle);
                for cdp_id in cdp_ids {
                    let _ = tab.call_method(Uninstall { id: cdp_id });
                }
                "已清空所有浏览器插件目录。".into()
            }
            _ => unreachable!(),
        };
        if out.is_empty() {
            out = "ok".into();
        }
        Ok(Some(out))
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_dir_rejects_sensitive_and_outside_workspace_paths() {
        let home = std::env::var("HOME").unwrap_or_else(|_| "/Users/test".into());
        let ssh_dir = format!("{home}/.ssh");
        let err = normalize_dir(&ssh_dir).expect_err("must reject ~/.ssh");
        assert!(
            err.contains("access denied") || err.contains("sensitive"),
            "unexpected err: {err}"
        );

        let ext_dir = std::env::temp_dir().join(format!("ol-ext-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&ext_dir).unwrap();
        std::fs::write(ext_dir.join("manifest.json"), r#"{"name":"demo","version":"1.0","manifest_version":3}"#).unwrap();
        let ok = normalize_dir(ext_dir.to_str().unwrap()).unwrap();
        assert!(ok.is_dir());
        assert!(manifest_info(&ok).is_ok());
        let _ = std::fs::remove_dir_all(&ext_dir);
    }

    #[test]
    fn loaded_ids_are_tracked_and_cleared_per_scope() {
        let h1 = 20001;
        let h2 = 20002;
        cleanup_scope(h1);
        cleanup_scope(h2);
        record_loaded_id(h1, "/tmp/ext-a", "cdp-id-a");
        record_loaded_id(h2, "/tmp/ext-b", "cdp-id-b");
        assert_eq!(take_loaded_ids_for_dirs(h1, &["/tmp/ext-a".into()]), vec!["cdp-id-a"]);
        assert!(take_loaded_ids_for_dirs(h1, &["/tmp/ext-a".into()]).is_empty());
        assert_eq!(take_all_loaded_ids(h2), vec!["cdp-id-b"]);
    }
}
