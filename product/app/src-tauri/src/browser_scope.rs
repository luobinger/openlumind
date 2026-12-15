use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};

pub struct Scope {
    pub handle: u64,
    pub conv: String,
    active: AtomicBool,
    pub(super) automation: super::AutomationState,
    pub pane: Mutex<crate::embedded_browser::BrowserPaneStore>,
    pub app: OnceLock<tauri::AppHandle>,
    pub bridge_operation: Mutex<()>,
    pub bridge_used: AtomicBool,
}

impl Scope {
    pub fn ensure_active(&self) -> Result<(), String> {
        if self.active.load(Ordering::Acquire) {
            Ok(())
        } else {
            Err("browser scope expired".into())
        }
    }

    pub fn profile_path(&self) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("openlumind-browser-{}", self.handle))
    }
}

#[derive(Default)]
struct Registry {
    scopes: HashMap<u64, Arc<Scope>>,
}

impl Registry {
    fn page(&mut self, conv: &str, create: bool) -> Result<Arc<Scope>, String> {
        if conv.trim().is_empty() || conv.len() > 512 {
            return Err("browser scope requires a bounded conversation id".into());
        }
        if let Some(scope) = self.scopes.values().find(|scope| scope.conv == conv) {
            return Ok(scope.clone());
        }
        if !create {
            return Err("unknown browser conversation".into());
        }
        if self.scopes.len() >= 128 {
            return Err("browser scope limit reached; release an unused conversation".into());
        }
        let handle = loop {
            let candidate = (uuid::Uuid::new_v4().as_u128() as u64) & ((1u64 << 53) - 1);
            if candidate != 0 && !self.scopes.contains_key(&candidate) {
                break candidate;
            }
        };
        let scope = Arc::new(Scope {
            handle, conv: conv.into(), active: AtomicBool::new(true),
            automation: super::AutomationState::default(),
            pane: Mutex::new(crate::embedded_browser::BrowserPaneStore::default()),
            app: OnceLock::new(),
            bridge_operation: Mutex::new(()),
            bridge_used: AtomicBool::new(false),
        });
        self.scopes.insert(handle, scope.clone());
        Ok(scope)
    }

    fn resolve(&self, on: Option<&Value>, conv: Option<&str>) -> Result<Arc<Scope>, String> {
        let scope = match on {
            Some(Value::Number(number)) => {
                let handle = number.as_u64().filter(|handle| *handle > 0 && *handle < (1u64 << 53))
                    .ok_or("invalid numeric browser handle")?;
                self.scopes.get(&handle).cloned().ok_or("unknown or expired browser handle")?
            }
            None | Some(Value::Null) | Some(Value::Bool(true)) if conv.is_some() => {
                let conv = conv.unwrap();
                self.scopes.values().find(|scope| scope.conv == conv).cloned()
                    .ok_or("unknown browser conversation")?
            }
            _ => return Err("browser action requires a numeric conversation handle".into()),
        };
        if conv.is_some_and(|conv| conv != scope.conv) {
            return Err("browser handle belongs to another conversation".into());
        }
        scope.ensure_active()?;
        Ok(scope)
    }

    fn release(&mut self, handle: u64) -> Result<Arc<Scope>, String> {
        let scope = self.scopes.remove(&handle).ok_or("unknown or expired browser handle")?;
        scope.active.store(false, Ordering::Release);
        Ok(scope)
    }
}

static REGISTRY: LazyLock<Mutex<Registry>> = LazyLock::new(|| Mutex::new(Registry::default()));

pub fn resolve(on: Option<&Value>, conv: Option<&str>) -> Result<Arc<Scope>, String> {
    REGISTRY.lock().map_err(|_| "browser scope lock poisoned")?.resolve(on, conv)
}

pub fn release(handle: u64) -> Result<Arc<Scope>, String> {
    let scope = REGISTRY.lock().map_err(|_| "browser scope lock poisoned")?.release(handle)?;
    super::cleanup_scope_state(scope.handle);
    Ok(scope)
}

pub fn drain() -> Vec<Arc<Scope>> {
    let scopes: Vec<Arc<Scope>> = {
        let Ok(mut registry) = REGISTRY.lock() else { return Vec::new() };
        registry.scopes.drain().map(|(_, scope)| {
            scope.active.store(false, Ordering::Release);
            scope
        }).collect()
    };
    for scope in &scopes {
        super::cleanup_scope_state(scope.handle);
    }
    scopes
}

pub fn page(op: &str, conv: Option<&str>, id: Option<&Value>, label: Option<&str>) -> Result<Value, String> {
    let conv = conv.ok_or("browser_page requires a conversation id")?;
    let mut released_handle = None;
    let scope = {
        let mut registry = REGISTRY.lock().map_err(|_| "browser scope lock poisoned")?;
        match op {
            "get" => registry.page(conv, true)?,
            "peek" | "hello" | "busy" | "idle" => registry.resolve(id, Some(conv))?,
            "release" => {
                let scope = registry.resolve(id, Some(conv))?;
                let scope = registry.release(scope.handle)?;
                released_handle = Some(scope.handle);
                super::retire(scope.clone());
                scope
            }
            _ => return Err("unsupported browser_page operation".into()),
        }
    };
    if let Some(handle) = released_handle {
        super::cleanup_scope_state(handle);
    }
    Ok(json!({"ok":true,"local":true,"on":scope.handle,"conv":conv,"label":label.unwrap_or(""),"main":false}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scopes_reject_forgery_and_keep_old_close_away_from_replacement() {
        let mut registry = Registry::default();
        let first = registry.page("a", true).unwrap();
        let other = registry.page("b", true).unwrap();
        assert_ne!(first.handle, other.handle);
        assert_ne!(first.profile_path(), other.profile_path());
        assert!(first.handle > 0 && first.handle < (1u64 << 53));
        assert!(registry.resolve(Some(&json!(first.handle)), Some("b")).is_err());
        for on in [json!(true), json!(false), json!("1"), json!(-1), json!(0), json!(1.5), json!(9007199254740992u64), json!(1)] {
            assert!(registry.resolve(Some(&on), None).is_err(), "{on}");
        }
        assert!(registry.resolve(None, None).is_err());
        assert!(registry.resolve(Some(&json!(true)), Some("a")).is_ok());
        registry.release(first.handle).unwrap();
        let replacement = registry.page("a", true).unwrap();
        assert_ne!(first.handle, replacement.handle);
        assert!(first.ensure_active().is_err());
        assert!(registry.release(first.handle).is_err());
        assert!(replacement.ensure_active().is_ok());
        assert!(other.ensure_active().is_ok());
    }
}
