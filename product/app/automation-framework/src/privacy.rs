//! Privacy boundary & screenshot redaction for `automation-server`.
//!
//! Protects password managers, keychains, personal messengers, email clients,
//! and crypto/financial wallets from accidental AI inspection or input injection.

use serde_json::{json, Value};

#[cfg(all(feature = "system", any(target_os = "macos", target_os = "windows")))]
use crate::vision::WinRect;

const PASSWORD_APPS: &[&str] = &[
    "1password",
    "bitwarden",
    "keepass",
    "dashlane",
    "lastpass",
    "keychain access",
    "keychain",
    "passwords",
    "钥匙串访问",
    "钥匙串",
    "密码",
    "enpass",
    "nordpass",
    "proton pass",
];

const MESSENGER_APPS: &[&str] = &[
    "wechat",
    "微信",
    "qq",
    "telegram",
    "signal",
    "whatsapp",
    "messages",
    "信息",
    "mail",
    "邮件",
    "outlook",
    "lark",
    "feishu",
    "飞书",
    "dingtalk",
    "钉钉",
    "slack",
    "discord",
];

const FINANCE_APPS: &[&str] = &[
    "metamask",
    "ledger live",
    "trezor suite",
    "exodus",
    "phantom",
    "alipay",
    "支付宝",
];

/// Classify an app display name or bundle ID into a privacy category, if sensitive.
pub fn classify_app(name: &str, bundle_id: &str) -> Option<&'static str> {
    let hay = format!("{} {}", name.trim(), bundle_id.trim()).to_ascii_lowercase();
    if hay.trim().is_empty() {
        return None;
    }
    if PASSWORD_APPS.iter().any(|k| hay.contains(k)) {
        return Some("password_manager");
    }
    if FINANCE_APPS.iter().any(|k| hay.contains(k)) {
        return Some("finance_wallet");
    }
    if MESSENGER_APPS.iter().any(|k| {
        if *k == "qq" || *k == "mail" {
            hay.split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
                .any(|tok| tok == *k)
        } else {
            hay.contains(k)
        }
    }) {
        return Some("personal_comms");
    }
    None
}

#[cfg(all(feature = "system", any(target_os = "macos", target_os = "windows")))]
#[derive(Debug, Clone)]
pub struct PrivateWindow {
    pub rect: WinRect,
    pub app: String,
    pub category: &'static str,
}

/// Enumerate all currently visible on-screen windows belonging to privacy-sensitive apps.
#[cfg(all(feature = "system", any(target_os = "macos", target_os = "windows")))]
pub fn visible_private_windows() -> Vec<PrivateWindow> {
    let stack = crate::system::window_stack();
    let mut out = Vec::new();
    for w in stack {
        let name = crate::platform::tree::name_of(w.pid).unwrap_or_default();
        if let Some(cat) = classify_app(&name, "") {
            out.push(PrivateWindow {
                rect: w,
                app: name,
                category: cat,
            });
        }
    }
    out
}

/// Perform `privacy.check` for an explicit app/pid or the current frontmost window.
#[cfg(all(feature = "system", any(target_os = "macos", target_os = "windows")))]
pub fn check_target(app: Option<&str>, pid: Option<i32>) -> Value {
    let resolved_pid = pid
        .filter(|&p| p > 0)
        .or_else(|| {
            app.map(str::trim)
                .filter(|s| !s.is_empty())
                .and_then(|a| crate::platform::tree::resolve_app(a).ok().map(|m| m.pid))
        })
        .or_else(crate::platform::tree::frontmost_pid);

    let resolved_name = resolved_pid
        .and_then(crate::platform::tree::name_of)
        .or_else(|| app.map(|s| s.trim().to_string()))
        .unwrap_or_default();

    let category = classify_app(&resolved_name, "");
    let private_windows = visible_private_windows();
    let blocked = category.is_some();
    json!({
        "blocked": blocked,
        "allowed": !blocked,
        "category": category,
        "app": resolved_name,
        "pid": resolved_pid,
        "reason": category.map(|c| format!("受隐私保护的应用（{c}）：{resolved_name}")),
        "private_windows": private_windows.iter().map(|pw| json!({
            "pid": pw.rect.pid,
            "app": pw.app,
            "category": pw.category,
            "x": pw.rect.x,
            "y": pw.rect.y,
            "width": pw.rect.w,
            "height": pw.rect.h,
        })).collect::<Vec<_>>(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_sensitive_apps_and_allows_dev_tools() {
        assert_eq!(classify_app("1Password", "com.1password.1password"), Some("password_manager"));
        assert_eq!(classify_app("Keychain Access", ""), Some("password_manager"));
        assert_eq!(classify_app("微信", "com.tencent.xinWeChat"), Some("personal_comms"));
        assert_eq!(classify_app("Slack", ""), Some("personal_comms"));
        assert_eq!(classify_app("Ledger Live", ""), Some("finance_wallet"));
        assert_eq!(classify_app("Visual Studio Code", "com.microsoft.VSCode"), None);
        assert_eq!(classify_app("Finder", "com.apple.finder"), None);
        assert_eq!(classify_app("Terminal", "com.apple.Terminal"), None);
        // Word-boundary check so "EmailValidator" or "sqqueue" don't false-match "mail"/"qq"
        assert_eq!(classify_app("SqQueueTool", ""), None);
    }
}
