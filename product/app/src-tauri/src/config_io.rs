use serde_json::Value;
use std::path::{Path, PathBuf};

fn suffixed(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

pub(crate) fn read_json(path: &Path) -> Result<Option<Value>, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if let (Some(parent), Some(name)) = (path.parent(), path.file_name()) {
                let prefix = format!("{}.corrupt-", name.to_string_lossy());
                if parent.exists() && std::fs::read_dir(parent).map_err(|error| error.to_string())?
                    .any(|item| item.is_ok_and(|entry| entry.file_name().to_string_lossy().starts_with(&prefix))) {
                    return Err("configuration was quarantined and has no restored primary; refusing empty defaults".into());
                }
            }
            return Ok(None);
        },
        Err(error) => return Err(format!("configuration read failed; original preserved: {error}")),
    };
    if let Ok(value) = serde_json::from_slice(&bytes) { return Ok(Some(value)); }
    let backup = suffixed(path, ".bak");
    let healthy: Option<Value> = match std::fs::read(&backup) {
        Ok(bytes) => serde_json::from_slice(&bytes).ok(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(format!("configuration backup unreadable; original preserved: {error}")),
    };
    let corrupt = suffixed(path, &format!(".corrupt-{}-{}", chrono::Utc::now().timestamp_millis(), uuid::Uuid::new_v4()));
    std::fs::rename(path, &corrupt).map_err(|error| format!("cannot quarantine corrupt configuration: {error}"))?;
    if let Some(value) = healthy {
        atomic_json(path, &value)?;
        tracing::warn!(path = %path.display(), backup = %corrupt.display(), "restored healthy configuration backup");
        return Ok(Some(value));
    }
    std::fs::copy(&corrupt, path).map_err(|error| error.to_string())?;
    crate::mcp::restrict_to_current_user(path, false)?;
    Err(format!("configuration corrupt; preserved as {}; no healthy backup", corrupt.display()))
}

pub(crate) fn atomic_json(path: &Path, value: &Value) -> Result<(), String> {
    use std::io::Write;
    let temporary = suffixed(path, &format!(".{}.tmp", uuid::Uuid::new_v4()));
    let bytes = serde_json::to_vec_pretty(value).map_err(|error| error.to_string())?;
    let mut options = std::fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)] {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&temporary).map_err(|error| error.to_string())?;
    file.write_all(&bytes).map_err(|error| error.to_string())?;
    file.sync_all().map_err(|error| error.to_string())?;
    crate::mcp::restrict_to_current_user(&temporary, false)?;
    std::fs::rename(temporary, path).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn truncated_json_is_quarantined_and_healthy_backup_restored() {
        let directory = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&directory).unwrap();
        let path = directory.join("settings.json");
        std::fs::write(&path, "{\"key\":").unwrap();
        std::fs::write(suffixed(&path, ".bak"), "{\"key\":\"healthy\"}").unwrap();
        assert_eq!(read_json(&path).unwrap().unwrap()["key"], "healthy");
        assert!(std::fs::read_dir(&directory).unwrap().any(|item| item.unwrap().file_name().to_string_lossy().contains(".corrupt-")));
        std::fs::remove_dir_all(directory).unwrap();
    }
    #[test]
    fn io_failure_never_becomes_empty_configuration() {
        let directory = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&directory).unwrap();
        assert!(read_json(&directory).is_err());
        assert!(directory.is_dir());
        let path = directory.join("truncated.json");
        std::fs::write(&path, "{broken").unwrap();
        assert!(read_json(&path).is_err());
        assert_eq!(std::fs::read_to_string(path).unwrap(), "{broken");
        std::fs::remove_dir_all(directory).unwrap();
    }
}
