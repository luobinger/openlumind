//! macOS 主窗口原生材质（NSVisualEffectView）。
//!
//! 建窗时 `apply` 打开窗口透明并铺系统 Sidebar 材质。网页只有在宿主确认材质真的在位后，
//! 才把侧栏、标题栏这类外框改成半透明（根元素 `data-ol-material="on"`），否则维持实底：
//! 浏览器预览、额外窗口、其他平台、材质没铺上，看到的都和以前一样。
//!
//! 材质明暗跟随应用主题而不是系统外观，所以只改材质视图自己的 appearance，不碰
//! NSWindow.appearance：改窗口会连带改掉 WKWebView 的 prefers-color-scheme，
//! 应用"跟随系统"模式会被锁死在当时那一侧。

use serde_json::{json, Value};

/// window-vibrancy 0.6 给材质视图打的 tag（其 `src/macos/internal.rs` 的 `NS_VIEW_TAG_BLUR_VIEW`）。
/// 依赖升级后若对不上，查不到视图，命令如实回报 material=false，网页保持实底，不会半透明叠空白。
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
const MATERIAL_VIEW_TAG: isize = 91_376_254;

fn parse_theme(theme: &str) -> Result<bool, String> {
    match theme {
        "dark" => Ok(true),
        "light" => Ok(false),
        other => Err(format!("unknown window material theme: {other}")),
    }
}

/// 主窗口建窗前调用：窗口透明 + Sidebar 材质，材质随窗口前后台切换激活态（与系统侧栏一致）。
#[cfg(target_os = "macos")]
pub fn apply<'a, R: tauri::Runtime, M: tauri::Manager<R>>(
    builder: tauri::WebviewWindowBuilder<'a, R, M>,
) -> tauri::WebviewWindowBuilder<'a, R, M> {
    use tauri::window::{Effect, EffectState, EffectsBuilder};
    builder.transparent(true).effects(
        EffectsBuilder::new()
            .effect(Effect::Sidebar)
            .state(EffectState::FollowsWindowActiveState)
            .build(),
    )
}

/// 网页按当前 `data-theme` 调用：同步材质明暗，并回报材质是否在位、系统是否要求降低透明度。
#[tauri::command]
pub async fn window_material_sync(window: tauri::WebviewWindow, theme: String) -> Result<Value, String> {
    let dark = parse_theme(&theme)?;
    #[cfg(target_os = "macos")]
    {
        // 裸指针不是 Send；按地址带进主线程闭包，窗口由 Tauri 持有，命令执行期间不会释放。
        let ns_window = window.ns_window().map_err(|e| e.to_string())? as usize;
        let (tx, rx) = tokio::sync::oneshot::channel();
        window
            .run_on_main_thread(move || {
                // SAFETY: 在主线程调用 AppKit；指针来自 Tauri 持有的活窗口。
                let state = unsafe { macos::sync(ns_window as *mut std::ffi::c_void, dark) };
                let _ = tx.send(state);
            })
            .map_err(|e| e.to_string())?;
        let state = rx.await.map_err(|_| "window material sync dropped on main thread".to_string())?;
        Ok(json!({ "material": state.material, "reduceTransparency": state.reduce_transparency }))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, dark);
        Ok(json!({ "material": false, "reduceTransparency": false }))
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use objc2::msg_send;
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2_foundation::NSString;

    pub struct State {
        pub material: bool,
        pub reduce_transparency: bool,
    }

    /// # Safety
    /// 必须在主线程调用，`ns_window` 为活着的 NSWindow。
    pub unsafe fn sync(ns_window: *mut std::ffi::c_void, dark: bool) -> State {
        State {
            material: unsafe { tint(ns_window.cast(), dark) },
            reduce_transparency: unsafe { reduce_transparency() },
        }
    }

    /// 找到 window-vibrancy 铺的材质视图并设定其外观；找不到或类型不对就回报 false。
    unsafe fn tint(window: *mut AnyObject, dark: bool) -> bool {
        if window.is_null() {
            return false;
        }
        let (Some(effect_class), Some(appearance_class)) =
            (AnyClass::get(c"NSVisualEffectView"), AnyClass::get(c"NSAppearance"))
        else {
            return false;
        };
        unsafe {
            let content: *mut AnyObject = msg_send![window, contentView];
            if content.is_null() {
                return false;
            }
            let view: *mut AnyObject = msg_send![content, viewWithTag: super::MATERIAL_VIEW_TAG];
            if view.is_null() {
                return false;
            }
            let is_effect: Bool = msg_send![view, isKindOfClass: effect_class];
            if !is_effect.as_bool() {
                return false;
            }
            let name = NSString::from_str(if dark { "NSAppearanceNameDarkAqua" } else { "NSAppearanceNameAqua" });
            let appearance: *mut AnyObject = msg_send![appearance_class, appearanceNamed: &*name];
            if appearance.is_null() {
                return false;
            }
            let () = msg_send![view, setAppearance: appearance];
        }
        true
    }

    /// 系统"降低透明度"打开时，材质会被系统画成实底；网页也随之回到实底外框。
    unsafe fn reduce_transparency() -> bool {
        let Some(workspace_class) = AnyClass::get(c"NSWorkspace") else {
            return false;
        };
        unsafe {
            let workspace: *mut AnyObject = msg_send![workspace_class, sharedWorkspace];
            if workspace.is_null() {
                return false;
            }
            let reduce: Bool = msg_send![workspace, accessibilityDisplayShouldReduceTransparency];
            reduce.as_bool()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn theme_accepts_only_light_and_dark() {
        assert_eq!(parse_theme("dark"), Ok(true));
        assert_eq!(parse_theme("light"), Ok(false));
        for bad in ["", "auto", "system", "Dark"] {
            assert!(parse_theme(bad).is_err(), "{bad:?} must be rejected");
        }
    }
    // MATERIAL_VIEW_TAG 与 window-vibrancy 源码的一致性由 release/frontend/test_window_material.py
    // 按 Cargo.lock 锁定版本核对；这里写同值断言只是同义反复。
}
