//! 官方素材页需要短期链接或受控跳转。仅在用户选择下载 ZIP 时访问来源。
use crate::net_guard::{build_pinned_client, resolve_and_validate, EgressPolicy};
use reqwest::{Response, Url};
use std::{io::Read, path::Path, time::Duration};

const MAX_PACKAGE: usize = 128 * 1024 * 1024;
const MAX_UNPACKED: u64 = 512 * 1024 * 1024;

/// 仅匹配目录所用的两类 URL，其余 URL 仍走原下载逻辑。
pub(super) fn package_page(raw: &str) -> bool {
    let Ok(url) = Url::parse(raw) else { return false; };
    match url.host_str() {
        Some("kenney.nl") => url.path().starts_with("/assets/"),
        Some("github.com") => url.path().starts_with("/KayKit-Game-Assets/")
            && url.path().contains("/archive/") && url.path().ends_with(".zip"),
        _ => false,
    }
}

/// 来源页和每个跳转目标都重新解析公网地址，并固定本次连接使用的 IP。
async fn get(mut url: Url, page: &Url, limit: usize) -> Result<Vec<u8>, String> {
    for _ in 0..5 {
        let allowed = match page.host_str() {
            Some("kenney.nl") => url.host_str() == Some("kenney.nl"),
            Some("github.com") => matches!(url.host_str(), Some("github.com" | "codeload.github.com"))
                && url.path().starts_with("/KayKit-Game-Assets/"),
            _ => false,
        };
        if !allowed || url.scheme() != "https" || url.port().is_some()
            || !url.username().is_empty() || url.password().is_some() {
            return Err("素材下载目标不在允许的作者站点范围内".into());
        }
        let target = resolve_and_validate(url.as_str(), EgressPolicy::PublicOnly).await?;
        let client = build_pinned_client(&target, Duration::from_secs(60))?;
        let response: Response = client.get(target.url)
            .header(reqwest::header::REFERER, page.as_str())
            .send().await.map_err(|e| e.without_url().to_string())?;
        if response.status().is_redirection() {
            url = response.headers().get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok()).and_then(|loc| url.join(loc).ok())
                .ok_or("作者站点返回了无效的跳转")?;
            continue;
        }
        if !response.status().is_success() {
            return Err(format!("作者站点返回 HTTP {}", response.status().as_u16()));
        }
        if limit == MAX_PACKAGE && !super::downloadable_asset_content_type("zip",
            response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("")) {
            return Err("作者站点未返回压缩包".into());
        }
        return super::response_bytes_limited(response, limit, "素材下载").await
            .map_err(|_| "读取素材失败或内容超过上限".into());
    }
    Err("素材下载重定向次数过多".into())
}

/// 复用作者页公开的免费入口，签名链接只在本次下载中使用。
async fn package_url(page: &Url) -> Result<Url, String> {
    if page.host_str() != Some("kenney.nl") {
        return Ok(page.clone());
    }
    let html = get(page.clone(), page, 1024 * 1024).await?;
    let id = regex::bytes::Regex::new(r#"data-download-id=['"]([0-9a-f]+)['"]"#).unwrap()
        .captures(&html).and_then(|c| std::str::from_utf8(c.get(1)?.as_bytes()).ok())
        .ok_or("作者页未提供下载，请前往来源页核对")?;
    let endpoint = page.join(&format!("/download-link/{id}")).map_err(|_| "下载地址有误")?;
    let reply = get(endpoint, page, 16384).await?;
    let link: serde_json::Value = serde_json::from_slice(&reply).map_err(|_| "下载链接获取失败")?;
    Url::parse(link["url"].as_str().ok_or("作者未提供下载链接")?).map_err(|_| "下载链接无效".into())
}

/// 读到每项结尾让 ZIP 库核对 CRC，限制实际解压量，避免仅依赖目录中声明的大小。
fn validate_zip(bytes: &[u8]) -> Result<(), String> {
    if !bytes.starts_with(b"PK\x03\x04") { return Err("返回内容不是 ZIP 素材".into()); }
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(bytes)).map_err(|_| "ZIP 目录损坏")?;
    let mut remaining = MAX_UNPACKED;
    for i in 0..zip.len() {
        let file = zip.by_index(i).map_err(|_| "ZIP 条目无法读取")?;
        let expected = file.size();
        if file.enclosed_name().is_none() || expected > remaining {
            return Err("ZIP 条目越界或解压内容过大".into());
        }
        let n = std::io::copy(&mut file.take(expected + 1), &mut std::io::sink())
            .map_err(|_| "ZIP 条目校验失败")?;
        if n != expected { return Err("ZIP 条目长度不符".into()); }
        remaining -= n;
    }
    if remaining == MAX_UNPACKED { return Err("ZIP 中没有素材数据".into()); }
    Ok(())
}

/// 两个 IPC 入口共用，None 表示不属于游戏目录下载，继续原先的普通文件流程。
pub(crate) async fn download_catalog_zip(raw: &str, target: &Path) -> Result<Option<u64>, String> {
    if !package_page(raw) || !target.extension().is_some_and(|s| s.eq_ignore_ascii_case("zip")) {
        return Ok(None);
    }
    if target.symlink_metadata().is_ok() { return Err("素材目标已存在".into()); }
    let page = Url::parse(raw).map_err(|_| "作者页格式错误")?;
    let url = package_url(&page).await?;
    let data = get(url, &page, MAX_PACKAGE).await?;
    let target = target.to_owned();
    tokio::task::spawn_blocking(move || {
        use std::io::Write;
        validate_zip(&data)?;
        let target = crate::files::require_inside_workspace(&target.to_string_lossy(), true)?;
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = std::fs::OpenOptions::new().write(true).create_new(true)
            .open(&target).map_err(|e| format!("无法新建素材文件: {e}"))?;
        out.write_all(&data).map_err(|e| format!("保存素材失败: {e}"))?;
        Ok(Some(data.len() as u64))
    }).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "访问 Kenney 与 KayKit 官方站点，需指定 OL_GAME_TEST_DIR 现有草稿目录"]
    async fn catalog_live_downloads() {
        let base = std::env::var("OL_GAME_TEST_DIR").unwrap();
        let root = Path::new(&base).join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&root).unwrap();
        let dir = root.to_string_lossy().to_string();
        crate::files::register_workspace_root(dir.clone()).unwrap();
        for (query, kind, field, suffix) in [
            ("impact", "sound", "url", ".ogg"),
            ("skeletons", "model", "download_url", ".gltf"),
        ] {
            let results = crate::game_assets::search_game_assets(
                String::new(), String::new(), query.into(), Some(kind.into()),
            ).await.unwrap();
            let url = results["results"][0][field].as_str().unwrap().to_owned();
            let dest = format!("{query}.zip");
            let receipt = crate::net::download_file(dir.clone(), url.clone(), dest.clone()).await.unwrap();
            let bytes = std::fs::read(root.join(&dest)).unwrap();
            let archive = zip::ZipArchive::new(std::io::Cursor::new(&bytes)).unwrap();
            assert!(archive.file_names().any(|n| n.ends_with(suffix)));
            println!("{receipt}，包含 {suffix}");
            assert!(crate::net::download_file(dir.clone(), url.clone(), dest).await.is_err());
            let asset = crate::game_assets::download_asset(
                dir.clone(), url, query.into(), Some(kind.into()),
            ).await.unwrap();
            let file = std::fs::read(root.join(asset["path"].as_str().unwrap())).unwrap();
            assert_eq!(file.len() as u64, asset["bytes"].as_u64().unwrap());
            validate_zip(&file).unwrap();
        }
    }
}
