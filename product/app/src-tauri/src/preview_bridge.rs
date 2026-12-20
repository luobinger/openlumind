//! 把 OpenLumind 自有本地测试预览调试桥注入到子帧。
//!
//! 仅在用户主动打开的本地回环测试预览子帧（localhost / 127.0.0.1 / 0.0.0.0 / [::1]）
//! 且宿主 origin 通过白名单校验时激活；外部站点与主帧均直接退出，不采集用户内容或凭据。
//!
//! 脚本正文与前端消费端共同维护在 Next 自主管理目录
//! `src-next/features/browser/preview-bridge.js`，由 `include_str!` 在编译期读入，
//! 保持单一自有源码，避免双份漂移或依赖任何冻结旧前端资产。

/// 桥的单一自有源码（位于 `src-next/features/browser/preview-bridge.js`）。
const PREVIEW_BRIDGE_JS: &str =
    include_str!("../../src-next/features/browser/preview-bridge.js");

pub fn init<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("preview-bridge")
        .js_init_script_on_all_frames(PREVIEW_BRIDGE_JS)
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embeds_independent_openlumind_bridge_script() {
        assert!(!PREVIEW_BRIDGE_JS.is_empty());
        assert!(PREVIEW_BRIDGE_JS.contains("__openlumind"));
        assert!(PREVIEW_BRIDGE_JS.contains("__openlumindPreviewBridge"));
        assert!(PREVIEW_BRIDGE_JS.contains("window.parent === window"));
        assert!(PREVIEW_BRIDGE_JS.contains("LOOPBACK_HOST_RE"));
        assert!(PREVIEW_BRIDGE_JS.contains("isAllowedHostOrigin"));
        assert!(!PREVIEW_BRIDGE_JS.contains("postMessage(payload, \"*\")"));
        assert!(!PREVIEW_BRIDGE_JS.contains("postMessage(msg, \"*\")"));
    }

    #[test]
    fn references_only_independent_next_bridge_script() {
        let src = include_str!("preview_bridge.rs");
        let prod_src = src.split("#[cfg(test)]").next().unwrap_or(src);
        let code_only: String = prod_src
            .lines()
            .filter(|line| !line.trim_start().starts_with("//"))
            .collect::<Vec<_>>()
            .join("\n");
        let mut include_args = Vec::new();
        let mut rest = code_only.as_str();
        while let Some(idx) = rest.find("include_str!(") {
            let after = rest[idx + "include_str!(".len()..].trim_start();
            if let Some(quoted) = after.strip_prefix('"') {
                if let Some(end) = quoted.find('"') {
                    include_args.push(&quoted[..end]);
                    rest = &quoted[end + 1..];
                    continue;
                }
            }
            panic!("preview_bridge.rs contains a non-literal include_str! argument");
        }
        assert_eq!(
            include_args,
            vec!["../../src-next/features/browser/preview-bridge.js"],
            "preview_bridge.rs production code must include only the Next-owned bridge script"
        );
        assert!(code_only.contains(".js_init_script_on_all_frames(PREVIEW_BRIDGE_JS)"));
    }

    #[test]
    fn plugin_builder_constructs_cleanly() {
        use tauri::plugin::Plugin;
        let plugin = init::<tauri::Wry>();
        assert_eq!(plugin.name(), "preview-bridge");
    }
}
