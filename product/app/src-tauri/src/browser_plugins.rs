//! 浏览器扩展（解包目录）管理。
//! 以前的 browser.rs 只有 set_extension_dirs 一个内部入口，模型没有对应动作可调；
//! 这里补 browser_extensions 的 list / load / remove / clear，并在返回里写明
//! Chrome 137+ 已忽略启动参数加载扩展的限制，避免把「已配置」说成「已生效」。

use std::path::{Path, PathBuf};

use headless_chrome::protocol::cdp::Extensions::{LoadUnpacked, Uninstall};
use serde_json::{json, Value};

use super::{extension_dirs, set_extension_dirs, with_tab, BrowserState};

fn normalize_dir(raw: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(raw.trim());
    if !path.is_dir() {
        return Err(format!("扩展目录不存在：{}", path.display()));
    }
    std::fs::canonicalize(&path).map_err(|e| format!("解析扩展目录失败：{e}"))
}

fn manifest_info(dir: &Path) -> Result<Value, String> {
    let manifest_path = dir.join("manifest.json");
    let text = std::fs::read_to_string(&manifest_path)
        .map_err(|e| format!("读取 manifest.json 失败：{e}"))?;
    let value: Value = serde_json::from_str(&text).map_err(|e| format!("manifest.json 不是合法 JSON：{e}"))?;
    if !value.get("name").and_then(Value::as_str).is_some_and(|s| !s.trim().is_empty()) {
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

/// 浏览器插件管理：op=list/load/remove/clear。
#[tauri::command]
pub async fn browser_extensions(
    op: Option<String>,
    path: Option<String>,
    id: Option<String>,
    on: Option<Value>,
) -> Result<BrowserState, String> {
    let op = op.unwrap_or_else(|| "list".into()).to_ascii_lowercase();
    let message = match op.as_str() {
        "list" | "ls" => describe_dirs(&extension_dirs()),
        "load" | "add" | "install" => {
            let raw = path.clone().or_else(|| id.clone()).ok_or("load 需要 path（解包扩展目录）")?;
            let dir = normalize_dir(&raw)?;
            manifest_info(&dir)?;
            let mut dirs = extension_dirs();
            let dir_text = dir.to_string_lossy().to_string();
            if !dirs.iter().any(|d| d == &dir_text) {
                dirs.push(dir_text.clone());
                set_extension_dirs(dirs);
            }
            format!("已登记插件目录：{dir_text}\n{}", describe_dirs(&extension_dirs()))
        }
        "remove" | "uninstall" | "unload" => {
            let needle = path
                .as_deref()
                .or(id.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or("remove 需要 path 或 id")?
                .to_string();
            let canonical = normalize_dir(&needle).ok().map(|p| p.to_string_lossy().to_string());
            let mut dirs = extension_dirs();
            let before = dirs.len();
            dirs.retain(|d| {
                let by_path = d == &needle || canonical.as_deref() == Some(d.as_str());
                let by_name = manifest_info(Path::new(d))
                    .ok()
                    .and_then(|i| i.get("name").and_then(Value::as_str).map(str::to_string))
                    .is_some_and(|n| n == needle);
                !(by_path || by_name)
            });
            if dirs.len() == before {
                return Err(format!("没有找到匹配的插件：{needle}"));
            }
            set_extension_dirs(dirs);
            format!("已移除插件 {needle}。\n{}", describe_dirs(&extension_dirs()))
        }
        "clear" | "reset" => {
            set_extension_dirs(Vec::new());
            "已清空所有浏览器插件目录。".into()
        }
        other => return Err(format!("extensions 不支持 op={other}（可用 list/load/remove/clear）")),
    };
    let cdp_load = if matches!(op.as_str(), "load" | "add" | "install") {
        path.clone()
    } else {
        None
    };
    let cdp_uninstall = if matches!(op.as_str(), "remove" | "uninstall" | "unload") {
        id.clone().or_else(|| path.clone())
    } else {
        None
    };
    with_tab(on, move |tab, _scope| {
        let mut out = message.clone();
        if let Some(dir) = cdp_load.as_deref() {
            match tab.call_method(LoadUnpacked { path: dir.to_string() }) {
                Ok(loaded) => out.push_str(&format!("\n当前浏览器已加载扩展 id={}", loaded.id)),
                Err(e) => out.push_str(&format!(
                    "\n当前浏览器的调试接口未加载扩展（{e}）：已登记目录，改用 Edge/Brave/Chromium 或重启后生效。"
                )),
            }
        }
        if let Some(target) = cdp_uninstall.as_deref() {
            if target.starts_with('/') || target.starts_with('~') {
                if let Ok(manifest) = manifest_info(Path::new(target)) {
                    let ext_id = manifest
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .to_string();
                    if !ext_id.is_empty() {
                        let _ = tab.call_method(Uninstall { id: ext_id });
                    }
                }
            } else if let Err(e) = tab.call_method(Uninstall { id: target.to_string() }) {
                out.push_str(&format!("\n当前浏览器卸载扩展未成功：{e}"));
            }
        }
        Ok(Some(out))
    })
    .await
}
