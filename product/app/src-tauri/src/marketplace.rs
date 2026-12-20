use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use futures_util::StreamExt;
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

const REGISTRY_URL_ENV: &str = "OPENLUMIND_MARKETPLACE_REGISTRY_URL";
const MAX_MARKETPLACE_ARCHIVE: usize = 64 * 1024 * 1024;
const MAX_REGISTRY_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
const REGISTRY_CACHE_TTL: Duration = Duration::from_secs(300);

type RegistryCache = Option<(Instant, Vec<MarketplaceEntry>)>;
static REGISTRY_CACHE: Lazy<Mutex<RegistryCache>> = Lazy::new(|| Mutex::new(None));

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MarketplaceEntry {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub author: String,
    pub download_url: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub downloads: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RegistryResponse {
    extensions: Vec<MarketplaceEntry>,
}

fn extensions_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("extensions");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn validate_entry_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 100 || id.starts_with('.') {
        return Err("invalid marketplace extension id".into());
    }
    let ok = id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if ok {
        Ok(())
    } else {
        Err("marketplace extension id may only contain letters, digits, '.', '_' or '-'".into())
    }
}

fn validate_download_url(url: &str) -> Result<reqwest::Url, String> {
    let parsed = reqwest::Url::parse(url).map_err(|e| format!("invalid download URL: {e}"))?;
    if parsed.scheme() != "https" {
        return Err("marketplace downloads must use HTTPS".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("download URL must not contain credentials".into());
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| "download URL must include a host".to_string())?;
    if host.eq_ignore_ascii_case("localhost") || host.ends_with(".localhost") {
        return Err("download URL must not target localhost".into());
    }
    if let Ok(ip) = host.trim_matches(|c| c == '[' || c == ']').parse::<std::net::IpAddr>() {
        if crate::net_guard::ip_blocked(ip, crate::net_guard::EgressPolicy::PublicOnly) {
            return Err("download URL must not target local or private addresses".into());
        }
    }
    Ok(parsed)
}

async fn response_bytes_with_limit(
    resp: reqwest::Response,
    limit: usize,
    label: &str,
) -> Result<Vec<u8>, String> {
    if let Some(len) = resp.content_length() {
        if len > limit as u64 {
            return Err(format!("{label} is too large"));
        }
    }

    let mut bytes = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("failed to read {label}: {e}"))?;
        if bytes.len().saturating_add(chunk.len()) > limit {
            return Err(format!("{label} is too large"));
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn download_archive_with_limit(resp: reqwest::Response) -> Result<Vec<u8>, String> {
    response_bytes_with_limit(resp, MAX_MARKETPLACE_ARCHIVE, "download").await
}

#[tauri::command]
pub async fn marketplace_list() -> Result<Vec<MarketplaceEntry>, String> {
    {
        let cache = REGISTRY_CACHE.lock().map_err(|e| e.to_string())?;
        if let Some((fetched_at, entries)) = cache.as_ref() {
            if fetched_at.elapsed() < REGISTRY_CACHE_TTL {
                return Ok(entries.clone());
            }
        }
    }

    let Ok(registry_url) = std::env::var(REGISTRY_URL_ENV) else {
        return Ok(Vec::new());
    };
    let registry_url = registry_url.trim();
    if registry_url.is_empty() {
        return Ok(Vec::new());
    }
    let parsed_registry = validate_download_url(registry_url)?;

    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;

    let resp = client
        .get(parsed_registry)
        .send()
        .await
        .map_err(|e| format!("failed to fetch registry: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("registry returned status {}", resp.status()));
    }

    let bytes = response_bytes_with_limit(resp, MAX_REGISTRY_RESPONSE_BYTES, "registry").await?;
    let registry: RegistryResponse =
        serde_json::from_slice(&bytes).map_err(|e| format!("invalid registry format: {e}"))?;

    let entries = registry.extensions;
    if let Ok(mut cache) = REGISTRY_CACHE.lock() {
        *cache = Some((Instant::now(), entries.clone()));
    }
    Ok(entries)
}

#[tauri::command]
pub async fn marketplace_install(
    app: AppHandle,
    entry: MarketplaceEntry,
) -> Result<String, String> {
    validate_entry_id(&entry.id)?;
    const MAX_REDIRECT_HOPS: usize = 5;
    let mut current_url = entry.download_url.clone();
    let mut final_resp: Option<reqwest::Response> = None;

    for hop in 0..=MAX_REDIRECT_HOPS {
        let parsed = validate_download_url(&current_url)?;
        let target = crate::net_guard::resolve_and_validate(
            parsed.as_str(),
            crate::net_guard::EgressPolicy::PublicOnly,
        )
        .await?;
        let client = crate::net_guard::build_pinned_client(&target, Duration::from_secs(60))?;
        let resp = client
            .get(target.url.clone())
            .send()
            .await
            .map_err(|e| format!("download failed: {e}"))?;
        if resp.status().is_redirection() {
            let Some(loc) = resp.headers().get(reqwest::header::LOCATION).and_then(|v| v.to_str().ok()) else {
                final_resp = Some(resp);
                break;
            };
            if hop >= MAX_REDIRECT_HOPS {
                return Err("download exceeded redirect limit".into());
            }
            let next = target
                .url
                .join(loc.trim())
                .map_err(|_| "invalid redirect download URL".to_string())?;
            current_url = next.to_string();
            continue;
        }
        final_resp = Some(resp);
        break;
    }

    let resp = final_resp.ok_or_else(|| "download received no response".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("download returned status {}", resp.status()));
    }

    let bytes = download_archive_with_limit(resp).await?;

    let dir = extensions_dir(&app)?;
    let archive_path = dir.join(format!("{}.zip", entry.id));
    tokio::fs::write(&archive_path, &bytes)
        .await
        .map_err(|e| e.to_string())?;

    let archive_str = archive_path.to_string_lossy().to_string();
    let result = crate::extensions::ext_install_from_path(app.clone(), archive_str).await?;
    if result.manifest.id != entry.id {
        let _ = crate::extensions::ext_uninstall(app, result.manifest.id.clone());
        let _ = std::fs::remove_file(&archive_path);
        return Err("downloaded extension id does not match the marketplace entry".into());
    }

    let _ = std::fs::remove_file(&archive_path);

    Ok(format!(
        "Installed {} v{}",
        result.manifest.name, result.manifest.version
    ))
}

#[tauri::command]
pub async fn marketplace_search(query: String) -> Result<Vec<MarketplaceEntry>, String> {
    let all = marketplace_list().await?;
    if query.is_empty() {
        return Ok(all);
    }
    let q = query.to_lowercase();
    Ok(all
        .into_iter()
        .filter(|e| {
            e.name.to_lowercase().contains(&q)
                || e.description.to_lowercase().contains(&q)
                || e.tags.iter().any(|t| t.to_lowercase().contains(&q))
                || e.id.to_lowercase().contains(&q)
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_like_marketplace_ids() {
        assert!(validate_entry_id("../evil").is_err());
        assert!(validate_entry_id("nested/evil").is_err());
        assert!(validate_entry_id(".hidden").is_err());
    }

    #[test]
    fn accepts_safe_marketplace_ids() {
        assert!(validate_entry_id("publisher.extension-1").is_ok());
        assert!(validate_entry_id("publisher_extension.2026").is_ok());
    }

    #[test]
    fn rejects_unsafe_download_urls() {
        assert!(validate_download_url("http://example.com/ext.zip").is_err());
        assert!(validate_download_url("https://localhost/ext.zip").is_err());
        assert!(validate_download_url("https://127.0.0.1/ext.zip").is_err());
        assert!(validate_download_url("file:///tmp/ext.zip").is_err());
    }

    #[test]
    fn accepts_public_https_download_url() {
        assert!(validate_download_url("https://example.com/ext.zip").is_ok());
    }

    #[test]
    fn net_guard_blocks_private_and_metadata_marketplace_targets() {
        let res = crate::net_guard::validate_with_resolver(
            "https://169.254.169.254/ext.zip",
            crate::net_guard::EgressPolicy::PublicOnly,
            |_, port| {
                Ok(vec![std::net::SocketAddr::new(
                    std::net::IpAddr::V4(std::net::Ipv4Addr::new(169, 254, 169, 254)),
                    port,
                )])
            },
        );
        assert!(res.is_err());
    }
}
