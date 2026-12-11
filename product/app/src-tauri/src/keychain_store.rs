#[cfg(test)]
static MOCK: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, String>>> =
    std::sync::LazyLock::new(|| std::sync::Mutex::new(std::collections::HashMap::new()));

#[cfg(all(not(test), target_os = "macos"))]
mod native {
    use std::ffi::c_void;
    const SERVICE: &[u8] = b"OpenLumind MCP";
    #[link(name = "Security", kind = "framework")]
    extern "C" {
        fn SecKeychainFindGenericPassword(keychain: *const c_void, service_len: u32, service: *const u8,
            account_len: u32, account: *const u8, length: *mut u32, data: *mut *mut c_void, item: *mut *mut c_void) -> i32;
        fn SecKeychainAddGenericPassword(keychain: *const c_void, service_len: u32, service: *const u8,
            account_len: u32, account: *const u8, length: u32, data: *const c_void, item: *mut *mut c_void) -> i32;
        fn SecKeychainItemModifyAttributesAndData(item: *mut c_void, attributes: *const c_void, length: u32, data: *const c_void) -> i32;
        fn SecKeychainItemFreeContent(attributes: *mut c_void, data: *mut c_void) -> i32;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" { fn CFRelease(item: *const c_void); }

    pub fn set(name: &str, value: &str) -> Result<(), String> {
        unsafe {
            let mut item = std::ptr::null_mut();
            let found = SecKeychainFindGenericPassword(std::ptr::null(), SERVICE.len() as u32, SERVICE.as_ptr(),
                name.len() as u32, name.as_ptr(), std::ptr::null_mut(), std::ptr::null_mut(), &mut item);
            let status = if found == 0 {
                let status = SecKeychainItemModifyAttributesAndData(item, std::ptr::null(), value.len() as u32, value.as_ptr().cast());
                CFRelease(item);
                status
            } else if found == -25300 {
                SecKeychainAddGenericPassword(std::ptr::null(), SERVICE.len() as u32, SERVICE.as_ptr(), name.len() as u32,
                    name.as_ptr(), value.len() as u32, value.as_ptr().cast(), std::ptr::null_mut())
            } else { found };
            if status == 0 { Ok(()) } else { Err(format!("MCP keychain error {status}; no plaintext fallback")) }
        }
    }
    pub fn get(name: &str) -> Result<String, String> {
        unsafe {
            let mut length = 0;
            let mut data = std::ptr::null_mut();
            let status = SecKeychainFindGenericPassword(std::ptr::null(), SERVICE.len() as u32, SERVICE.as_ptr(),
                name.len() as u32, name.as_ptr(), &mut length, &mut data, std::ptr::null_mut());
            if status != 0 { return Err(format!("MCP keychain error {status}; execution refused")); }
            let value = String::from_utf8(std::slice::from_raw_parts(data.cast::<u8>(), length as usize).to_vec())
                .map_err(|_| "invalid keychain data".into());
            SecKeychainItemFreeContent(std::ptr::null_mut(), data);
            value
        }
    }
}

pub(crate) fn set(name: &str, value: &str) -> Result<(), String> {
    #[cfg(test)]
    {
        MOCK.lock().map_err(|_| "credential store poisoned")?.insert(name.into(), value.into());
        Ok(())
    }
    #[cfg(all(not(test), target_os = "macos"))]
    { native::set(name, value) }
    #[cfg(all(not(test), not(target_os = "macos")))]
    {
        use std::io::Write;
        let path = encrypted_path(name)?;
        let sealed = crate::local_crypto::seal(value, "mcp-credentials")?;
        let temporary = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)] {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary).map_err(|_| "encrypted credential store unavailable")?;
        file.write_all(sealed.as_bytes()).map_err(|_| "credential write failed")?;
        file.sync_all().map_err(|_| "credential sync failed")?;
        std::fs::rename(temporary, path).map_err(|_| "credential commit failed".into())
    }
}

pub(crate) fn get(name: &str) -> Result<String, String> {
    #[cfg(test)]
    { MOCK.lock().map_err(|_| "credential store poisoned")?.get(name).cloned().ok_or_else(|| "credential missing".into()) }
    #[cfg(all(not(test), target_os = "macos"))]
    { native::get(name) }
    #[cfg(all(not(test), not(target_os = "macos")))]
    {
        let stored = std::fs::read_to_string(encrypted_path(name)?).map_err(|_| "credential unavailable")?;
        if !stored.starts_with("lc1:") { return Err("plaintext credential rejected".into()); }
        crate::local_crypto::open(&stored, "mcp-credentials")
    }
}

#[cfg(all(not(test), not(target_os = "macos")))]
fn encrypted_path(name: &str) -> Result<std::path::PathBuf, String> {
    use sha2::{Digest, Sha256};
    let home = std::env::var("HOME").map_err(|_| "HOME unavailable")?;
    let directory = std::path::PathBuf::from(home).join(".openlumind/credentials");
    std::fs::create_dir_all(&directory).map_err(|_| "credential directory unavailable")?;
    Ok(directory.join(format!("{:x}.enc", Sha256::digest(name.as_bytes()))))
}

pub(crate) fn protect_config(value: &mut serde_json::Value, scope: &str) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    match value {
        serde_json::Value::Object(map) => {
            for (key, child) in map {
                let location = format!("{scope}/{key}");
                let sensitive = ["token", "secret", "password", "authorization", "api_key", "apikey"].iter()
                    .any(|word| key.to_ascii_lowercase().contains(word))
                    || scope.ends_with("/headers") || scope.ends_with("/env");
                if sensitive && child.is_string() {
                    let plain = child.as_str().unwrap();
                    if plain.starts_with("keychain:") || plain.is_empty() { continue; }
                    let name = format!("{:x}", Sha256::digest(format!("{location}\0{plain}").as_bytes()));
                    set(&name, plain)?;
                    *child = serde_json::Value::String(format!("keychain:{name}"));
                } else { protect_config(child, &location)?; }
            }
        }
        serde_json::Value::Array(items) => {
            for (index, item) in items.iter_mut().enumerate() { protect_config(item, &format!("{scope}/{index}"))?; }
        }
        _ => {}
    }
    Ok(())
}

pub(crate) fn resolve(value: &str) -> Result<String, String> {
    match value.strip_prefix("keychain:") { Some(name) => get(name), None => Ok(value.into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn config_only_persists_references_and_mock_roundtrips() {
        let mut value = serde_json::json!({"mcpServers":{"test":{"env":{"API_TOKEN":"private-value"}}}});
        protect_config(&mut value, "fixture").unwrap();
        assert!(!value.to_string().contains("private-value"));
        assert_eq!(resolve(value["mcpServers"]["test"]["env"]["API_TOKEN"].as_str().unwrap()).unwrap(), "private-value");
        assert!(resolve("keychain:missing").is_err());
    }
}
