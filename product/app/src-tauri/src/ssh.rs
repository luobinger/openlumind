//! SSH config reader, key file discovery, TCP/banner probe, PTY SSH launcher,
//! and Keychain-backed secret storage (isolated under "OpenLumind SSH").

use serde::Serialize;
use std::io::Read;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::State;

use crate::terminal::{TermEvent, TerminalState};

const SSH_KEYCHAIN_SERVICE: &str = "OpenLumind SSH";

fn ssh_dir() -> Result<PathBuf, String> {
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map_err(|_| "cannot resolve home directory".to_string())?;
    Ok(PathBuf::from(home).join(".ssh"))
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SshHostEntry {
    pub host: String,
    pub host_name: Option<String>,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub identity_file: Option<String>,
    pub proxy_jump: Option<String>,
}

/// Parse `~/.ssh/config` into structured Host blocks (skipping wildcard-only entries).
#[tauri::command(async)]
pub fn ssh_config_read() -> Result<Vec<SshHostEntry>, String> {
    let path = ssh_dir()?.join("config");
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let raw = std::fs::read_to_string(&path)
        .map_err(|e| format!("failed to read ~/.ssh/config: {e}"))?;
    let mut entries: Vec<SshHostEntry> = Vec::new();
    let mut current_indices: Vec<usize> = Vec::new();

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.splitn(2, |c: char| c.is_whitespace() || c == '=');
        let key = parts.next().unwrap_or("").trim().to_ascii_lowercase();
        let val = parts.next().unwrap_or("").trim().trim_matches('"').to_string();
        if val.is_empty() {
            continue;
        }
        if key == "host" {
            current_indices.clear();
            for alias in val.split_whitespace() {
                if alias.contains('*') || alias.contains('?') || alias.starts_with('!') {
                    continue;
                }
                entries.push(SshHostEntry {
                    host: alias.to_string(),
                    ..Default::default()
                });
                current_indices.push(entries.len() - 1);
            }
            continue;
        }
        for &idx in &current_indices {
            if let Some(e) = entries.get_mut(idx) {
                match key.as_str() {
                    "hostname" => e.host_name = Some(val.clone()),
                    "user" => e.user = Some(val.clone()),
                    "port" => {
                        if let Ok(p) = val.parse::<u16>() {
                            e.port = Some(p);
                        }
                    }
                    "identityfile" => e.identity_file = Some(val.clone()),
                    "proxyjump" => e.proxy_jump = Some(val.clone()),
                    _ => {}
                }
            }
        }
    }
    Ok(entries)
}

/// List candidate SSH private key files in `~/.ssh`.
#[tauri::command(async)]
pub fn ssh_key_files() -> Result<Vec<String>, String> {
    let dir = ssh_dir()?;
    if !dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    let entries = std::fs::read_dir(&dir).map_err(|e| e.to_string())?;
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.')
            || name.ends_with(".pub")
            || name == "config"
            || name == "known_hosts"
            || name == "known_hosts.old"
            || name == "authorized_keys"
            || name == "environment"
        {
            continue;
        }
        // Quick check that the file looks like a private key header.
        if let Ok(mut f) = std::fs::File::open(&p) {
            let mut head = [0u8; 64];
            if let Ok(n) = f.read(&mut head) {
                let s = String::from_utf8_lossy(&head[..n]);
                if s.contains("PRIVATE KEY") {
                    out.push(p.to_string_lossy().into_owned());
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SshProbeResult {
    pub ok: bool,
    pub banner: Option<String>,
    pub latency_ms: u64,
    pub error: Option<String>,
}

/// Probe TCP reachability and SSH banner for `host:port`.
#[tauri::command(async)]
pub fn ssh_probe(
    host: String,
    port: Option<u16>,
    timeout_ms: Option<u64>,
) -> SshProbeResult {
    let host = host.trim().to_string();
    if host.is_empty() {
        return SshProbeResult {
            ok: false,
            banner: None,
            latency_ms: 0,
            error: Some("host is empty".into()),
        };
    }
    let port = port.unwrap_or(22);
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(5000).clamp(200, 15_000));
    let start = Instant::now();
    let addr = match (host.as_str(), port).to_socket_addrs() {
        Ok(mut iter) => match iter.next() {
            Some(a) => a,
            None => {
                return SshProbeResult {
                    ok: false,
                    banner: None,
                    latency_ms: start.elapsed().as_millis() as u64,
                    error: Some(format!("could not resolve {host}")),
                };
            }
        },
        Err(e) => {
            return SshProbeResult {
                ok: false,
                banner: None,
                latency_ms: start.elapsed().as_millis() as u64,
                error: Some(e.to_string()),
            };
        }
    };
    match TcpStream::connect_timeout(&addr, timeout) {
        Ok(mut stream) => {
            let _ = stream.set_read_timeout(Some(Duration::from_millis(1200)));
            let mut buf = [0u8; 256];
            let banner = stream
                .read(&mut buf)
                .ok()
                .filter(|&n| n > 0)
                .map(|n| String::from_utf8_lossy(&buf[..n]).trim().to_string());
            SshProbeResult {
                ok: true,
                banner,
                latency_ms: start.elapsed().as_millis() as u64,
                error: None,
            }
        }
        Err(e) => SshProbeResult {
            ok: false,
            banner: None,
            latency_ms: start.elapsed().as_millis() as u64,
            error: Some(e.to_string()),
        },
    }
}

/// Open an interactive `ssh` session inside a managed PTY tab.
#[tauri::command(async)]
pub fn ssh_open(
    state: State<TerminalState>,
    args: Vec<String>,
    cols: u16,
    rows: u16,
    label: Option<String>,
    meta: Option<String>,
    on_event: Channel<TermEvent>,
) -> Result<u32, String> {
    if args.is_empty() {
        return Err("ssh_open requires at least one argument".into());
    }
    let ssh_bin = crate::process_util::resolve_system_command("ssh");
    crate::terminal::spawn_custom_pty(
        &state,
        &ssh_bin,
        &args,
        None,
        cols,
        rows,
        label,
        meta,
        on_event,
    )
}

fn validate_ssh_secret_key(key: &str) -> Result<&str, String> {
    let k = key.trim();
    if k.is_empty() || k.len() > 128 {
        return Err("invalid ssh secret key".into());
    }
    Ok(k)
}

#[cfg(target_os = "macos")]
fn ssh_keychain_set(key: &str, secret: &str) -> Result<(), String> {
    let out = crate::process_util::command("/usr/bin/security")
        .args([
            "add-generic-password",
            "-U",
            "-s",
            SSH_KEYCHAIN_SERVICE,
            "-a",
            key,
            "-w",
            secret,
        ])
        .output()
        .map_err(|e| format!("security CLI failed: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn ssh_keychain_get(key: &str) -> Result<Option<String>, String> {
    let out = crate::process_util::command("/usr/bin/security")
        .args([
            "find-generic-password",
            "-s",
            SSH_KEYCHAIN_SERVICE,
            "-a",
            key,
            "-w",
        ])
        .output()
        .map_err(|e| format!("security CLI failed: {e}"))?;
    if out.status.success() {
        return Ok(Some(
            String::from_utf8_lossy(&out.stdout)
                .trim_end_matches('\n')
                .to_string(),
        ));
    }
    let err = String::from_utf8_lossy(&out.stderr).to_ascii_lowercase();
    if err.contains("could not be found") || err.contains("item not found") {
        return Ok(None);
    }
    Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
}

#[cfg(target_os = "macos")]
fn ssh_keychain_delete(key: &str) -> Result<(), String> {
    let _ = crate::process_util::command("/usr/bin/security")
        .args([
            "delete-generic-password",
            "-s",
            SSH_KEYCHAIN_SERVICE,
            "-a",
            key,
        ])
        .output();
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn ssh_keychain_set(_key: &str, _secret: &str) -> Result<(), String> {
    Err("SSH keychain storage requires macOS Keychain".into())
}

#[cfg(not(target_os = "macos"))]
fn ssh_keychain_get(_key: &str) -> Result<Option<String>, String> {
    Ok(None)
}

#[cfg(not(target_os = "macos"))]
fn ssh_keychain_delete(_key: &str) -> Result<(), String> {
    Ok(())
}

/// Save an SSH password or key passphrase into the OS Keychain.
#[tauri::command(async)]
pub fn ssh_secret_set(key: String, secret: String) -> Result<(), String> {
    let k = validate_ssh_secret_key(&key)?;
    if secret.is_empty() {
        return Err("secret is empty".into());
    }
    ssh_keychain_set(k, &secret)
}

/// Remove a stored SSH password or key passphrase from the OS Keychain.
#[tauri::command(async)]
pub fn ssh_secret_delete(key: String) -> Result<(), String> {
    let k = validate_ssh_secret_key(&key)?;
    ssh_keychain_delete(k)
}

/// Type a Keychain-stored SSH secret directly into an active PTY stdin (secret never enters JS).
#[tauri::command(async)]
pub fn ssh_secret_type(
    state: State<TerminalState>,
    id: u32,
    key: String,
) -> Result<bool, String> {
    let k = validate_ssh_secret_key(&key)?;
    let Some(secret) = ssh_keychain_get(k)? else {
        return Ok(false);
    };
    let payload = format!("{secret}\n");
    crate::terminal::write_bytes_direct(&state, id, payload.as_bytes())?;
    Ok(true)
}
