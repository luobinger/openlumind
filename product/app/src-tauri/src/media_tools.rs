//! Practical local utility IPCs: skills file download, `.olpack` zip pack/unpack,
//! software inventory, ffmpeg runner, image transformation, ephemeral static-site
//! and workflow-frame servers, avatar cache, HTML/PDF/PNG export, media preview,
//! office preview, music_now, and photo_search.

use base64::Engine;
use once_cell::sync::Lazy;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddrV4, TcpListener};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

static WORKFLOW_FRAMES: Lazy<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

fn openlumind_home_dir() -> Result<PathBuf, String> {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map_err(|_| "cannot resolve home directory".to_string())?;
    Ok(PathBuf::from(home).join(".openlumind"))
}

fn validate_safe_rel_path(rel: &str) -> Result<PathBuf, String> {
    let p = Path::new(rel.trim());
    if p.as_os_str().is_empty() || p.is_absolute() {
        return Err(format!("invalid relative path '{rel}'"));
    }
    let mut clean = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(seg) => clean.push(seg),
            Component::CurDir => {}
            _ => return Err(format!("path traversal denied in '{rel}'")),
        }
    }
    if clean.as_os_str().is_empty() {
        return Err("empty relative path".into());
    }
    Ok(clean)
}

/// Download a skill asset file into `~/.openlumind/skills/<name>/<rel>`.
#[tauri::command]
pub async fn skills_fetch_file(
    name: String,
    rel: String,
    url: String,
    headers: Option<HashMap<String, String>>,
    executable: Option<bool>,
) -> Result<String, String> {
    let safe_name: String = name
        .trim()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if safe_name.is_empty() {
        return Err("invalid skill name".into());
    }
    let safe_rel = validate_safe_rel_path(&rel)?;
    let validated = crate::net_guard::resolve_and_validate(
        &url,
        crate::net_guard::EgressPolicy::PublicOnly,
    )
    .await?;
    let client = crate::net_guard::build_pinned_client(&validated, std::time::Duration::from_secs(30))?;
    let mut req = client.get(validated.url);
    if let Some(hdrs) = headers {
        for (k, v) in hdrs {
            req = req.header(&k, &v);
        }
    }
    let resp = req
        .send()
        .await
        .map_err(|e| format!("download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > 20 * 1024 * 1024 {
        return Err("skill file exceeds 20 MiB limit".into());
    }

    let dest = openlumind_home_dir()?
        .join("skills")
        .join(&safe_name)
        .join(&safe_rel);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    if executable.unwrap_or(false) {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dest, std::fs::Permissions::from_mode(0o755));
    }
    Ok(dest.to_string_lossy().into_owned())
}

/// Pack files into a ZIP-based portable archive (`openlumind_pack`).
#[tauri::command(async)]
pub fn openlumind_pack(files: Vec<String>, out_path: String) -> Result<String, String> {
    let out = crate::files::require_inside_workspace(&out_path, true)?;
    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let f = std::fs::File::create(&out).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipWriter::new(f);
    let opts = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    for raw in files {
        let src = crate::files::require_inside_workspace(&raw, false)?;
        if !src.is_file() {
            continue;
        }
        let name = src
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| "file".into());
        let data = std::fs::read(&src).map_err(|e| e.to_string())?;
        zip.start_file(name, opts).map_err(|e| e.to_string())?;
        zip.write_all(&data).map_err(|e| e.to_string())?;
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(out.to_string_lossy().into_owned())
}

/// Unpack a ZIP-based portable archive safely with zip-slip protection (`openlumind_unpack`).
#[tauri::command(async)]
pub fn openlumind_unpack(path: String) -> Result<Value, String> {
    let resolved = crate::files::require_inside_workspace(&path, false)?;
    let f = std::fs::File::open(&resolved).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(f).map_err(|e| format!("invalid archive: {e}"))?;
    let mut entries = serde_json::Map::new();
    let mut total_bytes = 0usize;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        if entry.is_dir() {
            continue;
        }
        let name = entry.name().to_string();
        if validate_safe_rel_path(&name).is_err() {
            continue;
        }
        let mut buf = Vec::new();
        entry
            .by_ref()
            .take(5 * 1024 * 1024)
            .read_to_end(&mut buf)
            .map_err(|e| e.to_string())?;
        total_bytes += buf.len();
        if total_bytes > 25 * 1024 * 1024 {
            return Err("archive exceeds 25 MiB unpacked limit".into());
        }
        let val = match String::from_utf8(buf) {
            Ok(text) => Value::String(text),
            Err(e) => Value::String(format!(
                "base64:{}",
                base64::engine::general_purpose::STANDARD.encode(e.into_bytes())
            )),
        };
        entries.insert(name, val);
    }
    Ok(json!({ "ok": true, "files": entries }))
}

#[cfg(feature = "legacy-compat")]
#[tauri::command(async)]
pub fn mdo_pack(files: Vec<String>, out_path: String) -> Result<String, String> {
    openlumind_pack(files, out_path)
}

#[cfg(feature = "legacy-compat")]
#[tauri::command(async)]
pub fn mdo_unpack(path: String) -> Result<Value, String> {
    openlumind_unpack(path)
}

/// Probe installed local developer runtimes and CLI tools.
#[tauri::command(async)]
pub fn software_inventory() -> Value {
    let probes = [
        ("git", "--version"),
        ("node", "--version"),
        ("npm", "--version"),
        ("pnpm", "--version"),
        ("python3", "--version"),
        ("rustc", "--version"),
        ("cargo", "--version"),
        ("go", "version"),
        ("docker", "--version"),
        ("ffmpeg", "-version"),
        ("brew", "--version"),
        ("gh", "--version"),
    ];
    let mut tools = serde_json::Map::new();
    for (name, flag) in probes {
        let bin = crate::process_util::resolve_command(name, None);
        if let Ok(out) = crate::process_util::command(&bin)
            .arg(flag)
            .env("PATH", crate::process_util::augmented_path(None))
            .output()
        {
            if out.status.success() {
                let first = String::from_utf8_lossy(&out.stdout)
                    .lines()
                    .next()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                tools.insert(
                    name.to_string(),
                    json!({ "path": bin, "version": first }),
                );
            }
        }
    }
    json!({
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "tools": tools,
    })
}

/// Run `ffmpeg` or `ffprobe` directly without a shell and with bounded timeout.
#[tauri::command]
pub async fn run_ffmpeg(
    program: String,
    args: Vec<String>,
    timeout_secs: Option<u64>,
) -> Result<Value, String> {
    let prog = program.trim().to_ascii_lowercase();
    if prog != "ffmpeg" && prog != "ffprobe" {
        return Err(format!("run_ffmpeg only allows 'ffmpeg' or 'ffprobe', got '{program}'"));
    }
    let timeout = std::time::Duration::from_secs(timeout_secs.unwrap_or(120).clamp(1, 600));
    tauri::async_runtime::spawn_blocking(move || {
        let bin = crate::process_util::resolve_command(&prog, None);
        let mut child = crate::process_util::command(&bin)
            .args(&args)
            .env("PATH", crate::process_util::augmented_path(None))
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .map_err(|e| format!("failed to spawn {prog}: {e}"))?;
        let start = std::time::Instant::now();
        loop {
            match child.try_wait() {
                Ok(Some(_)) => break,
                Ok(None) => {
                    if start.elapsed() >= timeout {
                        let _ = child.kill();
                        let _ = child.wait();
                        return Err(format!("{prog} timed out after {}s", timeout.as_secs()));
                    }
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
                Err(e) => return Err(e.to_string()),
            }
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        Ok(json!({
            "code": out.status.code().unwrap_or(-1),
            "stdout": String::from_utf8_lossy(&out.stdout).into_owned(),
            "stderr": String::from_utf8_lossy(&out.stderr).into_owned(),
        }))
    })
    .await
    .map_err(|e| format!("run_ffmpeg task error: {e}"))?
}

/// Resize / convert an image inside the workspace using the `image` crate.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn transform_image(
    root: Option<String>,
    src: String,
    dest: String,
    width: Option<u32>,
    height: Option<u32>,
    format: Option<String>,
    _quality: Option<u8>,
    fit: Option<String>,
) -> Result<Value, String> {
    let resolve_rel = |p: &str| -> String {
        let path = Path::new(p);
        if path.is_absolute() {
            p.to_string()
        } else if let Some(ref r) = root {
            Path::new(r).join(p).to_string_lossy().into_owned()
        } else {
            p.to_string()
        }
    };
    let src_abs = crate::files::require_inside_workspace(&resolve_rel(&src), false)?;
    let dest_abs = crate::files::require_inside_workspace(&resolve_rel(&dest), true)?;

    let img = image::open(&src_abs).map_err(|e| format!("failed to open image: {e}"))?;
    let out_img = match (width, height) {
        (Some(w), Some(h)) if w > 0 && h > 0 => {
            if fit.as_deref() == Some("exact") || fit.as_deref() == Some("fill") {
                img.resize_exact(w, h, image::imageops::FilterType::Lanczos3)
            } else {
                img.resize(w, h, image::imageops::FilterType::Lanczos3)
            }
        }
        (Some(w), None) if w > 0 => img.resize(w, u32::MAX, image::imageops::FilterType::Lanczos3),
        (None, Some(h)) if h > 0 => img.resize(u32::MAX, h, image::imageops::FilterType::Lanczos3),
        _ => img,
    };
    if let Some(parent) = dest_abs.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let fmt = format
        .as_deref()
        .map(|f| f.to_ascii_lowercase())
        .or_else(|| {
            dest_abs
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
        })
        .unwrap_or_else(|| "png".into());
    let img_fmt = match fmt.as_str() {
        "jpg" | "jpeg" => image::ImageFormat::Jpeg,
        _ => image::ImageFormat::Png,
    };
    out_img
        .save_with_format(&dest_abs, img_fmt)
        .map_err(|e| format!("failed to save image: {e}"))?;
    Ok(json!({
        "dest": dest_abs.to_string_lossy().into_owned(),
        "width": out_img.width(),
        "height": out_img.height(),
        "format": fmt,
    }))
}

fn mime_for_path(p: &Path) -> &'static str {
    match p
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "pdf" => "application/pdf",
        _ => "application/octet-stream",
    }
}

/// Start an ephemeral loopback HTTP static file server serving a workspace directory.
#[tauri::command(async)]
pub fn static_site_open(dir: String) -> Result<Value, String> {
    let root = crate::files::require_preview_path(Path::new(&dir))?;
    if !root.is_dir() {
        return Err(format!("not a directory: '{dir}'"));
    }
    let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0))
        .map_err(|e| format!("bind failed: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let root_cloned = root.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let root_ref = root_cloned.clone();
            std::thread::spawn(move || {
                let mut stream = stream;
                let _ = stream.set_read_timeout(Some(std::time::Duration::from_secs(3)));
                let mut req_buf = [0u8; 4096];
                let Ok(n) = stream.read(&mut req_buf) else { return };
                let req = String::from_utf8_lossy(&req_buf[..n]);
                let raw_path = req
                    .lines()
                    .next()
                    .and_then(|l| l.split_whitespace().nth(1))
                    .unwrap_or("/");
                let clean_url = raw_path.split('?').next().unwrap_or("/").trim_start_matches('/');
                let decoded = url::form_urlencoded::parse(format!("p={clean_url}").as_bytes())
                    .next()
                    .map(|(_, v)| v.into_owned())
                    .unwrap_or_else(|| clean_url.to_string());
                let rel = if decoded.is_empty() {
                    PathBuf::from("index.html")
                } else {
                    match validate_safe_rel_path(&decoded) {
                        Ok(r) => r,
                        Err(_) => {
                            let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 9\r\n\r\nForbidden");
                            return;
                        }
                    }
                };
                let mut target = root_ref.join(&rel);
                if target.is_dir() {
                    target = target.join("index.html");
                }
                let Ok(canon) = std::fs::canonicalize(&target) else {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\n\r\nNot Found");
                    return;
                };
                if !canon.starts_with(&root_ref) || crate::files::require_preview_path(&target).is_err() {
                    let _ = stream.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 9\r\n\r\nForbidden");
                    return;
                }
                let Ok(body) = std::fs::read(&canon) else {
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\n\r\nNot Found");
                    return;
                };
                let header = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    mime_for_path(&canon),
                    body.len()
                );
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.write_all(&body);
            });
        }
    });
    Ok(json!({
        "port": port,
        "url": format!("http://127.0.0.1:{port}/"),
    }))
}

/// Open a workspace test report (HTML/PDF/text) in the default system viewer.
#[tauri::command(async)]
pub fn test_report_open(path: String) -> Result<Value, String> {
    let resolved = crate::files::require_inside_workspace(&path, false)?;
    if !resolved.exists() {
        return Err(format!("test report not found: '{path}'"));
    }
    #[cfg(target_os = "macos")]
    {
        let _ = crate::process_util::command("open").arg(&resolved).status();
    }
    Ok(json!({ "ok": true, "path": resolved.to_string_lossy().into_owned() }))
}

/// Grant read-only media preview access to a local path.
#[tauri::command(async)]
pub fn allow_media_preview(path: String) -> Result<String, String> {
    crate::files::grant_read_path(path)
}

fn avatar_cache_dir() -> Result<PathBuf, String> {
    let dir = openlumind_home_dir()?.join("cache").join("avatars");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// List cached avatar files under `~/.openlumind/cache/avatars`.
#[tauri::command(async)]
pub fn avatar_cache_list() -> Result<Vec<String>, String> {
    let dir = avatar_cache_dir()?;
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(&dir) {
        for e in rd.flatten() {
            if e.path().is_file() {
                out.push(e.path().to_string_lossy().into_owned());
            }
        }
    }
    out.sort();
    Ok(out)
}

/// Fetch and cache an avatar image locally under `~/.openlumind/cache/avatars`.
#[tauri::command]
pub async fn avatar_cache_fetch(url: String) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let validated = crate::net_guard::resolve_and_validate(
        &url,
        crate::net_guard::EgressPolicy::PublicOnly,
    )
    .await?;
    let hash = format!("{:x}", Sha256::digest(url.trim().as_bytes()));
    let dest = avatar_cache_dir()?.join(format!("{}.img", &hash[..24]));
    if dest.is_file() {
        return Ok(dest.to_string_lossy().into_owned());
    }
    let client = crate::net_guard::build_pinned_client(&validated, std::time::Duration::from_secs(10))?;
    let resp = client.get(validated.url).send().await.map_err(|e| e.to_string())?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > 4 * 1024 * 1024 {
        return Err("avatar exceeds 4 MiB limit".into());
    }
    std::fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
    Ok(dest.to_string_lossy().into_owned())
}

fn render_html_headless_png(html: &str, width: u32, height: u32) -> Result<Vec<u8>, String> {
    let tmp = std::env::temp_dir().join(format!("ol-render-{}.html", uuid::Uuid::new_v4()));
    std::fs::write(&tmp, html).map_err(|e| e.to_string())?;
    let file_url = format!("file://{}", tmp.to_string_lossy());
    let launch_opts = headless_chrome::LaunchOptions::default_builder()
        .window_size(Some((width.max(320), height.max(240))))
        .headless(true)
        .build()
        .map_err(|e| e.to_string())?;
    let res = (|| -> Result<Vec<u8>, String> {
        let browser =
            headless_chrome::Browser::new(launch_opts).map_err(|e| format!("headless chrome unavailable: {e}"))?;
        let tab = browser.new_tab().map_err(|e| e.to_string())?;
        tab.navigate_to(&file_url).map_err(|e| e.to_string())?;
        tab.wait_until_navigated().map_err(|e| e.to_string())?;
        tab.capture_screenshot(
            headless_chrome::protocol::cdp::Page::CaptureScreenshotFormatOption::Png,
            None,
            None,
            true,
        )
        .map_err(|e| e.to_string())
    })();
    let _ = std::fs::remove_file(&tmp);
    res
}

#[tauri::command]
pub async fn deck_print_pdf(html: String, out: String) -> Result<String, String> {
    let dest = crate::files::require_inside_workspace(&out, true)?;
    tauri::async_runtime::spawn_blocking(move || {
        let tmp = std::env::temp_dir().join(format!("ol-deck-{}.html", uuid::Uuid::new_v4()));
        std::fs::write(&tmp, html).map_err(|e| e.to_string())?;
        let file_url = format!("file://{}", tmp.to_string_lossy());
        let res = (|| -> Result<Vec<u8>, String> {
            let browser = headless_chrome::Browser::default()
                .map_err(|e| format!("headless chrome unavailable: {e}"))?;
            let tab = browser.new_tab().map_err(|e| e.to_string())?;
            tab.navigate_to(&file_url).map_err(|e| e.to_string())?;
            tab.wait_until_navigated().map_err(|e| e.to_string())?;
            tab.print_to_pdf(None).map_err(|e| e.to_string())
        })();
        let _ = std::fs::remove_file(&tmp);
        let pdf = res?;
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(&dest, &pdf).map_err(|e| e.to_string())?;
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| format!("deck_print_pdf task error: {e}"))?
}

#[tauri::command]
pub async fn deck_snapshot_png(
    html: String,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<Value, String> {
    let w = width.unwrap_or(1280);
    let h = height.unwrap_or(720);
    tauri::async_runtime::spawn_blocking(move || {
        let png = render_html_headless_png(&html, w, h)?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(png);
        Ok(json!({ "dataUrl": format!("data:image/png;base64,{b64}") }))
    })
    .await
    .map_err(|e| format!("deck_snapshot_png task error: {e}"))?
}

#[tauri::command]
pub async fn design_export_png(
    html: String,
    width: Option<u32>,
    height: Option<u32>,
    out: String,
) -> Result<String, String> {
    let dest = crate::files::require_inside_workspace(&out, true)?;
    let w = width.unwrap_or(1280);
    let h = height.unwrap_or(720);
    tauri::async_runtime::spawn_blocking(move || {
        let png = render_html_headless_png(&html, w, h)?;
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(&dest, &png).map_err(|e| e.to_string())?;
        Ok(dest.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| format!("design_export_png task error: {e}"))?
}

#[tauri::command]
pub async fn assembly_frame_capture(
    html: String,
    width: Option<u32>,
    height: Option<u32>,
) -> Result<String, String> {
    let w = width.unwrap_or(960);
    let h = height.unwrap_or(640);
    tauri::async_runtime::spawn_blocking(move || {
        let png = render_html_headless_png(&html, w, h)?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(png);
        Ok(format!("data:image/png;base64,{b64}"))
    })
    .await
    .map_err(|e| format!("assembly_frame_capture task error: {e}"))?
}

/// 预览读取的硬上限。office 文件是 ZIP，解压后可能远大于原文件；压缩炸弹用
/// 「单条目 + 总预算」两道闸挡住，读取永远走 `take`，不按条目自报大小分配。
const OFFICE_PREVIEW_MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;
const OFFICE_PREVIEW_MAX_TEXT_BYTES: usize = 256 * 1024;
const OFFICE_PREVIEW_MAX_ENTRY_BYTES: u64 = 8 * 1024 * 1024;
const OFFICE_PREVIEW_MAX_TOTAL_ENTRY_BYTES: u64 = 32 * 1024 * 1024;

fn office_text_ext(ext: &str) -> bool {
    matches!(
        ext,
        "txt" | "md" | "markdown" | "csv" | "tsv" | "json" | "log" | "xml" | "yaml" | "yml" | "ini" | "conf"
    )
}

fn truncate_utf8(mut text: String, max_bytes: usize) -> String {
    if text.len() <= max_bytes {
        return text;
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    text.truncate(end);
    text
}

/// `/Type/Page` 与 `/Type /Page` 都算页面对象，`/Type/Pages`（页面树）不算。
fn count_pdf_pages(bytes: &[u8]) -> usize {
    let mut count = 0;
    let mut index = 0;
    while index + 5 <= bytes.len() {
        if &bytes[index..index + 5] == b"/Type" {
            let mut after = index + 5;
            while after < bytes.len() && bytes[after] == b' ' {
                after += 1;
            }
            if after + 4 <= bytes.len()
                && &bytes[after..after + 4] == b"Page"
                && bytes.get(after + 4) != Some(&b's')
            {
                count += 1;
            }
        }
        index += 1;
    }
    count
}

/// 从 Office 的 XML 片段里抽纯文本：段落/行标签转换行，其余标签剥掉，实体解码。
/// 这不是完整 XML 解析器，只面向 docx/pptx 的文本层；表格与格式不在预览里伪装出来。
fn office_xml_text(xml: &str) -> String {
    let mut replaced = xml.to_string();
    for tag in [
        "</w:p>", "</a:p>", "</text:p>", "</si>", "</row>", "<w:br/>", "<w:br></w:br>",
    ] {
        replaced = replaced.replace(tag, "\n");
    }
    replaced = replaced.replace("<w:tab/>", "\t");
    let mut out = String::with_capacity(replaced.len());
    let mut in_tag = false;
    for ch in replaced.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    let out = crate::ai::decode_html_entities(&out);
    let mut cleaned = String::new();
    let mut blank = 0;
    for line in out.lines().map(str::trim_end) {
        if line.trim().is_empty() {
            blank += 1;
            if blank > 1 { continue; }
        } else {
            blank = 0;
        }
        cleaned.push_str(line);
        cleaned.push('\n');
    }
    cleaned
}

fn read_zip_entry(
    zip: &mut zip::ZipArchive<std::fs::File>,
    name: &str,
    budget: &mut u64,
) -> Result<Option<String>, String> {
    let mut entry = match zip.by_name(name) {
        Ok(entry) => entry,
        Err(zip::result::ZipError::FileNotFound) => return Ok(None),
        Err(error) => return Err(format!("office_preview: 无法读取 {name}：{error}")),
    };
    let declared = entry.size();
    if declared > OFFICE_PREVIEW_MAX_ENTRY_BYTES {
        return Err(format!(
            "office_preview: {name} 解压后 {declared} 字节，超过单条目上限 {}",
            OFFICE_PREVIEW_MAX_ENTRY_BYTES
        ));
    }
    if declared > *budget {
        return Err(format!(
            "office_preview: 文档解压总量超过 {} 字节上限，已停止读取",
            OFFICE_PREVIEW_MAX_TOTAL_ENTRY_BYTES
        ));
    }
    let mut bytes = Vec::new();
    entry
        .by_ref()
        .take(declared.saturating_add(1))
        .read_to_end(&mut bytes)
        .map_err(|error| format!("office_preview: 读取 {name} 失败：{error}"))?;
    if bytes.len() as u64 > declared {
        return Err(format!("office_preview: {name} 实际大小与 ZIP 声明不一致，已拒绝"));
    }
    *budget = budget.saturating_sub(bytes.len() as u64);
    Ok(Some(String::from_utf8_lossy(&bytes).into_owned()))
}

/// 精确数 `<tag>` / `<tag ...>`，不把 `<w:pPr` 这种同前缀标签算成 `<w:p>`。
fn count_xml_tag(xml: &str, tag: &str) -> usize {
    let needle = format!("<{tag}");
    let mut count = 0;
    let mut rest = xml;
    while let Some(index) = rest.find(&needle) {
        let after = &rest[index + needle.len()..];
        match after.chars().next() {
            Some('>') | Some('/') => count += 1,
            Some(ch) if ch.is_whitespace() => count += 1,
            _ => {}
        }
        rest = after;
    }
    count
}

fn xml_attribute(xml: &str, tag: &str, attribute: &str) -> Vec<String> {
    let needle = format!("<{tag}");
    let mut values = Vec::new();
    let mut rest = xml;
    while let Some(index) = rest.find(&needle) {
        let after = &rest[index..];
        let end = after.find('>').unwrap_or(after.len());
        let element = &after[..end];
        if let Some(attr_index) = element.find(&format!("{attribute}=\"")) {
            let value = &element[attr_index + attribute.len() + 2..];
            if let Some(close) = value.find('"') {
                values.push(crate::ai::decode_html_entities(&value[..close]));
            }
        }
        rest = &after[end.min(after.len())..];
        if rest.len() == after.len() { break; }
    }
    values
}

fn preview_docx(path: &Path, size: u64) -> Result<Value, String> {
    let file = std::fs::File::open(path).map_err(|error| format!("office_preview: {error}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|error| format!("office_preview: 不是有效的 docx：{error}"))?;
    let mut budget = OFFICE_PREVIEW_MAX_TOTAL_ENTRY_BYTES;
    let xml = read_zip_entry(&mut zip, "word/document.xml", &mut budget)?
        .ok_or_else(|| "office_preview: docx 缺少 word/document.xml，文件可能已损坏".to_string())?;
    let mut text = office_xml_text(&xml);
    let truncated = text.len() > OFFICE_PREVIEW_MAX_TEXT_BYTES;
    if truncated {
        text = truncate_utf8(text, OFFICE_PREVIEW_MAX_TEXT_BYTES);
    }
    let paragraphs = count_xml_tag(&xml, "w:p");
    let tables = count_xml_tag(&xml, "w:tbl");
    Ok(json!({
        "format": "docx",
        "text": text,
        "truncated": truncated,
        "metadata": {
            "paragraphs": paragraphs,
            "tables": tables,
            "bytesOnDisk": size,
        },
        "warnings": [],
    }))
}

fn preview_pptx(path: &Path, size: u64) -> Result<Value, String> {
    let file = std::fs::File::open(path).map_err(|error| format!("office_preview: {error}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|error| format!("office_preview: 不是有效的 pptx：{error}"))?;
    let mut slides: Vec<(u32, String)> = Vec::new();
    for index in 0..zip.len() {
        let name = zip.by_index(index).map(|entry| entry.name().to_string()).unwrap_or_default();
        let Some(number) = name
            .strip_prefix("ppt/slides/slide")
            .and_then(|rest| rest.strip_suffix(".xml"))
            .and_then(|number| number.parse::<u32>().ok())
        else {
            continue;
        };
        slides.push((number, name));
    }
    slides.sort_by_key(|(number, _)| *number);
    if slides.is_empty() {
        return Err("office_preview: pptx 里没有幻灯片，文件可能已损坏".into());
    }
    let mut budget = OFFICE_PREVIEW_MAX_TOTAL_ENTRY_BYTES;
    let mut text = String::new();
    let mut truncated = false;
    for (number, name) in &slides {
        text.push_str(&format!("[Slide {number}]\n"));
        if let Some(xml) = read_zip_entry(&mut zip, name, &mut budget)? {
            let slide = office_xml_text(&xml);
            text.push_str(&slide);
            if !slide.ends_with('\n') { text.push('\n'); }
        }
        if text.len() > OFFICE_PREVIEW_MAX_TEXT_BYTES {
            text = truncate_utf8(text, OFFICE_PREVIEW_MAX_TEXT_BYTES);
            truncated = true;
            break;
        }
    }
    Ok(json!({
        "format": "pptx",
        "text": text,
        "truncated": truncated,
        "metadata": {
            "slides": slides.len(),
            "bytesOnDisk": size,
        },
        "warnings": [],
    }))
}

fn preview_xlsx(path: &Path, size: u64) -> Result<Value, String> {
    let file = std::fs::File::open(path).map_err(|error| format!("office_preview: {error}"))?;
    let mut zip = zip::ZipArchive::new(file).map_err(|error| format!("office_preview: 不是有效的 xlsx：{error}"))?;
    let mut budget = OFFICE_PREVIEW_MAX_TOTAL_ENTRY_BYTES;
    let workbook = read_zip_entry(&mut zip, "xl/workbook.xml", &mut budget)?
        .ok_or_else(|| "office_preview: xlsx 缺少 xl/workbook.xml，文件可能已损坏".to_string())?;
    let sheets = xml_attribute(&workbook, "sheet", "name");
    // 共享字符串是去重池；单元格的 t="s" 存的是池下标。只把池拼出来会丢掉行列关系，
    // 所以第一张 worksheet 的值按行输出，文本单元格解析回池里的字符串。
    let shared: Vec<String> = read_zip_entry(&mut zip, "xl/sharedStrings.xml", &mut budget)?
        .map(|xml| {
            let mut values = Vec::new();
            let mut rest = xml.as_str();
            while let Some(start) = rest.find("<si") {
                let after = &rest[start..];
                let end = after.find("</si>").map(|index| index + 5).unwrap_or(after.len());
                values.push(office_xml_text(&after[..end]).trim().to_string());
                rest = &after[end.min(after.len())..];
                if rest.len() == after.len() { break; }
            }
            values
        })
        .unwrap_or_default();
    let mut sheet_name = None;
    let mut rows: Vec<String> = Vec::new();
    for index in 0..zip.len() {
        let name = zip.by_index(index).map(|entry| entry.name().to_string()).unwrap_or_default();
        if name.starts_with("xl/worksheets/sheet") && name.ends_with(".xml") {
            let xml = read_zip_entry(&mut zip, &name, &mut budget)?
                .ok_or_else(|| "office_preview: 读取 worksheet 失败".to_string())?;
            sheet_name = Some(name);
            for row in xml.split("</row>") {
                let mut cells: Vec<String> = Vec::new();
                for cell in row.split("</c>") {
                    let Some(value_start) = cell.find("<v>") else { continue };
                    let value = &cell[value_start + 3..];
                    let Some(value_end) = value.find("</v>") else { continue };
                    let raw = crate::ai::decode_html_entities(&value[..value_end]);
                    let is_shared = cell.contains("t=\"s\"");
                    cells.push(if is_shared {
                        raw.parse::<usize>()
                            .ok()
                            .and_then(|index| shared.get(index).cloned())
                            .unwrap_or_default()
                    } else {
                        raw
                    });
                }
                if !cells.is_empty() {
                    rows.push(cells.join("\t"));
                }
                if rows.len() >= 200 {
                    break;
                }
            }
            if xml.contains("<t>") && shared.is_empty() {
                // 内联字符串（t="inlineStr"）也走文本抽取，至少不让预览空白。
                let inline = office_xml_text(&xml);
                if !inline.trim().is_empty() { rows.push(inline.trim().to_string()); }
            }
            break;
        }
    }
    if rows.is_empty() && sheets.is_empty() {
        return Err("office_preview: xlsx 里没有工作表，文件可能已损坏".into());
    }
    let mut text = String::new();
    if !sheets.is_empty() {
        text.push_str(&format!("Sheets: {}\n", sheets.join(", ")));
    }
    if let Some(name) = &sheet_name {
        text.push_str(&format!("First sheet: {name}\n"));
    }
    text.push_str(&rows.join("\n"));
    let truncated = text.len() > OFFICE_PREVIEW_MAX_TEXT_BYTES;
    if truncated {
        text = truncate_utf8(text, OFFICE_PREVIEW_MAX_TEXT_BYTES);
    }
    Ok(json!({
        "format": "xlsx",
        "text": text,
        "truncated": truncated,
        "metadata": {
            "sheets": sheets,
            "sharedStrings": shared.len(),
            "previewRows": rows.len(),
            "bytesOnDisk": size,
        },
        "warnings": [],
    }))
}

fn preview_pdf(path: &Path, size: u64) -> Result<Value, String> {
    if size > OFFICE_PREVIEW_MAX_FILE_BYTES {
        return Err(format!(
            "office_preview: PDF 大小 {size} 字节，超过 {} 字节上限",
            OFFICE_PREVIEW_MAX_FILE_BYTES
        ));
    }
    let bytes = std::fs::read(path).map_err(|error| format!("office_preview: 读取 PDF 失败：{error}"))?;
    let header = String::from_utf8_lossy(&bytes[..bytes.len().min(16)]).to_string();
    let version = header
        .strip_prefix("%PDF-")
        .map(|rest| rest.chars().take_while(|ch| ch.is_ascii_digit() || *ch == '.').collect::<String>());
    let encrypted = bytes.windows(8).any(|window| window == b"/Encrypt");
    let page_markers = count_pdf_pages(&bytes);
    let mut warnings: Vec<String> = Vec::new();
    let mut text = String::new();
    if encrypted {
        warnings.push("PDF 已加密（/Encrypt）：只返回基础信息，不解密正文".to_string());
    } else {
        match pdf_extract::extract_text_from_mem(&bytes) {
            Ok(extracted) => text = extracted,
            Err(error) => warnings.push(format!("PDF 文本层提取失败：{error}")),
        }
    }
    let truncated = text.len() > OFFICE_PREVIEW_MAX_TEXT_BYTES;
    if truncated {
        text = truncate_utf8(text, OFFICE_PREVIEW_MAX_TEXT_BYTES);
        warnings.push(format!(
            "预览截断到 {} 字节；完整正文请用 read_document 或分段工具",
            OFFICE_PREVIEW_MAX_TEXT_BYTES
        ));
    }
    Ok(json!({
        "format": "pdf",
        "text": text,
        "truncated": truncated,
        "metadata": {
            "version": version,
            "pages": page_markers.max(1),
            "encrypted": encrypted,
            "bytesOnDisk": size,
        },
        "warnings": warnings,
    }))
}

fn preview_text_file(path: &Path, size: u64, ext: &str) -> Result<Value, String> {
    let file = std::fs::File::open(path).map_err(|error| format!("office_preview: {error}"))?;
    let mut bytes = Vec::new();
    file.take(OFFICE_PREVIEW_MAX_TEXT_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("office_preview: 读取文本失败：{error}"))?;
    let truncated = bytes.len() > OFFICE_PREVIEW_MAX_TEXT_BYTES || size > OFFICE_PREVIEW_MAX_TEXT_BYTES as u64;
    bytes.truncate(OFFICE_PREVIEW_MAX_TEXT_BYTES);
    let text = String::from_utf8_lossy(&bytes).into_owned();
    let lines = text.lines().count();
    Ok(json!({
        "format": ext,
        "text": text,
        "truncated": truncated,
        "metadata": { "lines": lines, "bytesOnDisk": size },
        "warnings": if truncated { json!([format!("预览截断到 {} 字节", OFFICE_PREVIEW_MAX_TEXT_BYTES)]) } else { json!([]) },
    }))
}

fn preview_document(path: &Path, ext: &str, size: u64) -> Result<Value, String> {
    if size > OFFICE_PREVIEW_MAX_FILE_BYTES {
        return Err(format!(
            "office_preview: 文件 {size} 字节，超过 {} 字节上限",
            OFFICE_PREVIEW_MAX_FILE_BYTES
        ));
    }
    match ext {
        "docx" => preview_docx(path, size),
        "pptx" => preview_pptx(path, size),
        "xlsx" => preview_xlsx(path, size),
        "pdf" => preview_pdf(path, size),
        other if office_text_ext(other) => preview_text_file(path, size, other),
        other => Err(format!(
            "office_preview: 不支持 .{other}；支持 docx/xlsx/pptx/pdf/txt/md/csv/json"
        )),
    }
}

/// Preview an Office document (returns structured read-only text summary).
#[tauri::command]
pub async fn office_preview(path: String) -> Result<Value, String> {
    let resolved = crate::files::require_inside_workspace(&path, false)?;
    if !resolved.is_file() {
        return Err(format!("file not found: '{path}'"));
    }
    let ext = resolved
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let size = std::fs::metadata(&resolved).map(|m| m.len()).unwrap_or(0);
    let display = resolved.to_string_lossy().into_owned();
    let kind = if ext == "pdf" {
        "pdf"
    } else if office_text_ext(&ext) {
        "text"
    } else {
        "office"
    };
    let preview_ext = ext.clone();
    let preview = tauri::async_runtime::spawn_blocking(move || preview_document(&resolved, &preview_ext, size))
        .await
        .map_err(|error| format!("office_preview task error: {error}"))??;
    Ok(json!({
        "ok": true,
        "path": display,
        "ext": ext,
        "size": size,
        "kind": kind,
        "preview": preview,
    }))
}

/// Capture a region of the main webview window using macOS `screencapture` when permitted.
#[tauri::command]
pub async fn webview_snapshot(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    _scale: Option<f64>,
) -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        if !crate::permissions::screen_recording_granted() {
            return Err("屏幕录制权限未授予，无法截取视图区域".into());
        }
        let rect = format!(
            "{},{},{},{}",
            x.round() as i32,
            y.round() as i32,
            width.max(1.0).round() as i32,
            height.max(1.0).round() as i32
        );
        tauri::async_runtime::spawn_blocking(move || {
            let tmp = std::env::temp_dir().join(format!("ol-snap-{}.png", uuid::Uuid::new_v4()));
            let status = crate::process_util::command("screencapture")
                .args(["-x", "-R", &rect, tmp.to_string_lossy().as_ref()])
                .status()
                .map_err(|e| format!("screencapture failed: {e}"))?;
            if !status.success() {
                let _ = std::fs::remove_file(&tmp);
                return Err("screencapture exited non-zero".into());
            }
            let bytes = std::fs::read(&tmp).map_err(|e| e.to_string())?;
            let _ = std::fs::remove_file(&tmp);
            let b64 = base64::engine::general_purpose::STANDARD.encode(bytes);
            Ok(format!("data:image/png;base64,{b64}"))
        })
        .await
        .map_err(|e| format!("webview_snapshot task error: {e}"))?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (x, y, width, height);
        Err("webview_snapshot is only supported on macOS".into())
    }
}

/// Serve a single-page workflow HTML snippet over an ephemeral loopback server.
#[tauri::command(async)]
pub fn workflow_frame_open(html: String) -> Result<String, String> {
    let listener = TcpListener::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0))
        .map_err(|e| format!("bind failed: {e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let url = format!("http://127.0.0.1:{port}/");
    let stop = Arc::new(AtomicBool::new(false));
    let stop_bg = stop.clone();
    if let Ok(mut map) = WORKFLOW_FRAMES.lock() {
        map.insert(url.clone(), stop);
    }
    let body = html.into_bytes();
    let _ = listener.set_nonblocking(true);
    std::thread::spawn(move || {
        while !stop_bg.load(Ordering::Relaxed) {
            match listener.accept() {
                Ok((mut stream, _)) => {
                    let mut req_buf = [0u8; 2048];
                    let _ = stream.read(&mut req_buf);
                    let header = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = stream.write_all(header.as_bytes());
                    let _ = stream.write_all(&body);
                }
                Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                    std::thread::sleep(std::time::Duration::from_millis(40));
                }
                Err(_) => break,
            }
        }
    });
    Ok(url)
}

/// Stop an ephemeral workflow HTML server created by `workflow_frame_open`.
#[tauri::command(async)]
pub fn workflow_frame_close(url: String) -> bool {
    if let Ok(mut map) = WORKFLOW_FRAMES.lock() {
        if let Some(stop) = map.remove(&url) {
            stop.store(true, Ordering::Relaxed);
            return true;
        }
    }
    false
}

/// Query currently playing music track on macOS (Apple Music / Spotify).
#[tauri::command(async)]
pub fn music_now() -> Value {
    #[cfg(target_os = "macos")]
    {
        for app in ["Spotify", "Music"] {
            let script = format!(
                r#"if application "{app}" is running then
tell application "{app}"
    if player state is playing then
        return (name of current track) & "|||" & (artist of current track)
    end if
end tell
end if
return """#
            );
            if let Ok(out) = crate::process_util::command("osascript")
                .args(["-e", &script])
                .output()
            {
                if out.status.success() {
                    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
                    if let Some((title, artist)) = s.split_once("|||") {
                        return json!({
                            "playing": true,
                            "app": app,
                            "title": title.trim(),
                            "artist": artist.trim(),
                        });
                    }
                }
            }
        }
    }
    json!({ "playing": false })
}

/// Search Wikimedia Commons for openly licensed photos matching `query`.
#[tauri::command]
pub async fn photo_search(
    query: String,
    max_results: Option<usize>,
    orientation: Option<String>,
    kind: Option<String>,
) -> Result<Value, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(json!({ "items": [] }));
    }
    let limit = max_results.unwrap_or(6).clamp(1, 20);
    let api = format!(
        "https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit={limit}&gsrsearch={}&prop=imageinfo&iiprop=url|size|extmetadata&iiurlwidth=1200&format=json",
        url::form_urlencoded::byte_serialize(q.as_bytes()).collect::<String>()
    );
    let validated = crate::net_guard::resolve_and_validate(
        &api,
        crate::net_guard::EgressPolicy::PublicOnly,
    )
    .await?;
    let client = crate::net_guard::build_pinned_client(&validated, std::time::Duration::from_secs(10))?;
    let resp = client.get(validated.url).send().await.map_err(|e| e.to_string())?;
    let data: Value = resp.json().await.map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    if let Some(pages) = data
        .get("query")
        .and_then(|q| q.get("pages"))
        .and_then(Value::as_object)
    {
        for page in pages.values() {
            let title = page.get("title").and_then(Value::as_str).unwrap_or("");
            if let Some(info) = page
                .get("imageinfo")
                .and_then(Value::as_array)
                .and_then(|a| a.first())
            {
                let url = info
                    .get("thumburl")
                    .or_else(|| info.get("url"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                let w = info.get("width").and_then(Value::as_u64).unwrap_or(0);
                let h = info.get("height").and_then(Value::as_u64).unwrap_or(0);
                if url.is_empty() {
                    continue;
                }
                if let Some(ref ori) = orientation {
                    if ori == "landscape" && h > w {
                        continue;
                    }
                    if ori == "portrait" && w > h {
                        continue;
                    }
                }
                items.push(json!({
                    "title": title,
                    "url": url,
                    "width": w,
                    "height": h,
                    "kind": kind.as_deref().unwrap_or("photo"),
                    "source": "wikimedia-commons",
                }));
            }
        }
    }
    Ok(json!({ "items": items }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workflow_frame_open_serves_html_and_closes() {
        let url = workflow_frame_open("<h1>hello</h1>".into()).unwrap();
        assert!(url.starts_with("http://127.0.0.1:"));
        assert!(workflow_frame_close(url));
    }

    #[test]
    fn validate_safe_rel_path_blocks_traversal() {
        assert!(validate_safe_rel_path("a/b.txt").is_ok());
        assert!(validate_safe_rel_path("../etc/passwd").is_err());
        assert!(validate_safe_rel_path("/etc/passwd").is_err());
    }

    fn preview_dir() -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("openlumind-office-preview-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_zip(path: &std::path::Path, entries: &[(&str, &str)]) {
        let file = std::fs::File::create(path).unwrap();
        let mut writer = zip::ZipWriter::new(file);
        for (name, content) in entries {
            writer
                .start_file(*name, zip::write::SimpleFileOptions::default())
                .unwrap();
            writer.write_all(content.as_bytes()).unwrap();
        }
        writer.finish().unwrap();
    }

    #[test]
    fn office_preview_extracts_real_docx_text_instead_of_only_metadata() {
        let dir = preview_dir();
        let path = dir.join("spec.docx");
        write_zip(
            &path,
            &[(
                "word/document.xml",
                "<w:document><w:body>\
                 <w:p><w:pPr><w:tabs/></w:pPr><w:r><w:t>液压泵</w:t></w:r><w:r><w:t>选型说明</w:t></w:r></w:p>\
                 <w:p><w:r><w:t>额定压力 31.5 MPa &amp; 排量 40 mL/r</w:t></w:r></w:p>\
                 <w:tbl><w:tblPr/><w:tr><w:tc><w:p><w:r><w:t>表1</w:t></w:r></w:p></w:tc></w:tr></w:tbl>\
                 </w:body></w:document>",
            )],
        );
        let size = std::fs::metadata(&path).unwrap().len();
        let preview = preview_document(&path, "docx", size).unwrap();
        assert_eq!(preview["format"], "docx");
        let text = preview["text"].as_str().unwrap();
        assert!(text.contains("液压泵选型说明"), "{text}");
        assert!(text.contains("31.5 MPa & 排量"), "实体必须解码: {text}");
        assert!(!text.contains("<w:t>"), "不能把 XML 标签当正文: {text}");
        assert_eq!(preview["metadata"]["paragraphs"], 3);
        assert_eq!(preview["metadata"]["tables"], 1);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn office_preview_reads_xlsx_sheet_names_and_cell_values() {
        let dir = preview_dir();
        let path = dir.join("report.xlsx");
        write_zip(
            &path,
            &[
                (
                    "xl/workbook.xml",
                    "<workbook><sheets><sheet name=\"选型\" sheetId=\"1\"/><sheet name=\"BOM\" sheetId=\"2\"/></sheets></workbook>",
                ),
                (
                    "xl/sharedStrings.xml",
                    "<sst><si><t>齿轮泵</t></si><si><t>高压柱塞泵</t></si></sst>",
                ),
                (
                    "xl/worksheets/sheet1.xml",
                    "<worksheet><sheetData>\
                     <row r=\"1\"><c r=\"A1\" t=\"s\"><v>0</v></c><c r=\"B1\" t=\"s\"><v>1</v></c></row>\
                     <row r=\"2\"><c r=\"A2\"><v>12</v></c><c r=\"B2\"><v>31.5</v></c></row>\
                     </sheetData></worksheet>",
                ),
            ],
        );
        let size = std::fs::metadata(&path).unwrap().len();
        let preview = preview_document(&path, "xlsx", size).unwrap();
        assert_eq!(preview["metadata"]["sheets"][0], "选型");
        assert_eq!(preview["metadata"]["sheets"][1], "BOM");
        assert_eq!(preview["metadata"]["sharedStrings"], 2);
        let text = preview["text"].as_str().unwrap();
        assert!(text.contains("齿轮泵\t高压柱塞泵"), "{text}");
        assert!(text.contains("12\t31.5"), "{text}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn office_preview_reads_pptx_slides_and_rejects_corrupt_or_huge_entries() {
        let dir = preview_dir();
        let path = dir.join("deck.pptx");
        write_zip(
            &path,
            &[
                ("ppt/slides/slide1.xml", "<p:sld><a:p><a:r><a:t>第一页</a:t></a:r></a:p></p:sld>"),
                ("ppt/slides/slide2.xml", "<p:sld><a:p><a:r><a:t>第二页</a:t></a:r></a:p></p:sld>"),
            ],
        );
        let size = std::fs::metadata(&path).unwrap().len();
        let preview = preview_document(&path, "pptx", size).unwrap();
        let text = preview["text"].as_str().unwrap();
        assert!(text.contains("[Slide 1]") && text.contains("第一页"), "{text}");
        assert!(text.contains("[Slide 2]") && text.contains("第二页"), "{text}");
        assert_eq!(preview["metadata"]["slides"], 2);

        let corrupt = dir.join("broken.docx");
        std::fs::write(&corrupt, b"this is not a zip").unwrap();
        let size = std::fs::metadata(&corrupt).unwrap().len();
        let error = preview_document(&corrupt, "docx", size).unwrap_err();
        assert!(error.contains("不是有效的 docx"), "{error}");

        // 压缩炸弹：单条目声明/实际 9 MB，超过 8 MB 上限，必须在分配前拒绝。
        let bomb = dir.join("bomb.docx");
        let huge = "x".repeat(9 * 1024 * 1024);
        write_zip(&bomb, &[("word/document.xml", &huge)]);
        let size = std::fs::metadata(&bomb).unwrap().len();
        let error = preview_document(&bomb, "docx", size).unwrap_err();
        assert!(error.contains("超过单条目上限"), "{error}");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn office_preview_covers_text_csv_and_pdf_basic_info() {
        let dir = preview_dir();
        let text_path = dir.join("readme.md");
        std::fs::write(&text_path, "# 标题\n正文 第二行\n").unwrap();
        let size = std::fs::metadata(&text_path).unwrap().len();
        let preview = preview_document(&text_path, "md", size).unwrap();
        assert_eq!(preview["format"], "md");
        assert_eq!(preview["metadata"]["lines"], 2);
        assert!(preview["text"].as_str().unwrap().contains("正文"));

        let csv_path = dir.join("bom.csv");
        let big = format!("型号,数量\n{}", "齿轮泵,12\n".repeat(40_000));
        std::fs::write(&csv_path, big).unwrap();
        let size = std::fs::metadata(&csv_path).unwrap().len();
        let preview = preview_document(&csv_path, "csv", size).unwrap();
        assert_eq!(preview["truncated"], true);
        assert!(preview["text"].as_str().unwrap().len() <= OFFICE_PREVIEW_MAX_TEXT_BYTES);

        let pdf_path = dir.join("page.pdf");
        let pdf = "%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n\
                   2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n\
                   3 0 obj << /Type /Page /Parent 2 0 R >> endobj\n%%EOF\n";
        std::fs::write(&pdf_path, pdf).unwrap();
        let size = std::fs::metadata(&pdf_path).unwrap().len();
        let preview = preview_document(&pdf_path, "pdf", size).unwrap();
        assert_eq!(preview["format"], "pdf");
        assert_eq!(preview["metadata"]["version"], "1.4");
        assert_eq!(preview["metadata"]["pages"], 1, "页面树 /Pages 不能被当成页面");
        assert!(!preview["metadata"]["encrypted"].as_bool().unwrap());

        let unknown = dir.join("legacy.doc");
        std::fs::write(&unknown, b"legacy").unwrap();
        let size = std::fs::metadata(&unknown).unwrap().len();
        let error = preview_document(&unknown, "doc", size).unwrap_err();
        assert!(error.contains("不支持 .doc"), "{error}");
        let _ = std::fs::remove_dir_all(dir);
    }
}
