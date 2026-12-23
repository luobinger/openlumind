//! SSH config reader, key file discovery, TCP/banner probe, PTY SSH launcher,
//! and Keychain-backed secret storage (isolated under "OpenLumind SSH").

use serde::Serialize;
use std::io::Read;
use std::net::{TcpStream, ToSocketAddrs};
use std::path::PathBuf;
use std::str::FromStr;
use std::time::{Duration, Instant};
use tauri::ipc::Channel;
use tauri::State;

use crate::terminal::{TermEvent, TerminalState};

const SSH_KEYCHAIN_SERVICE: &str = "OpenLumind SSH";
const SSH_SAFE_FLAGS: &[&str] = &[
    "-4", "-6", "-C", "-N", "-T", "-q", "-t", "-tt", "-v", "-vv", "-vvv",
];

fn has_control_character(value: &str) -> bool {
    value
        .chars()
        .any(|ch| ch <= '\u{1f}' || ('\u{7f}'..='\u{9f}').contains(&ch))
}

fn valid_ssh_user(user: &str) -> bool {
    !user.is_empty()
        && !user.starts_with('-')
        && user
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
}

fn valid_ssh_ipv6(value: &str) -> bool {
    let mut zone_parts = value.split('%');
    let address = zone_parts.next().unwrap_or_default();
    let zone = zone_parts.next();
    if zone_parts.next().is_some() {
        return false;
    }
    if let Some(zone) = zone {
        if zone.is_empty()
            || !zone
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-'))
        {
            return false;
        }
    }
    address.contains(':') && std::net::Ipv6Addr::from_str(address).is_ok()
}

fn valid_ssh_host(raw: &str) -> bool {
    if raw.is_empty()
        || raw.len() > 512
        || raw.starts_with('-')
        || has_control_character(raw)
        || raw.chars().any(char::is_whitespace)
    {
        return false;
    }
    if raw.contains('[') || raw.contains(']') {
        return raw.starts_with('[')
            && raw.ends_with(']')
            && !raw[1..raw.len() - 1].contains('[')
            && !raw[1..raw.len() - 1].contains(']')
            && valid_ssh_ipv6(&raw[1..raw.len() - 1]);
    }
    if raw.contains(':') {
        return valid_ssh_ipv6(raw);
    }
    raw.bytes().all(|byte| {
        byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'.' | b'-' | b'+')
    })
}

fn valid_ssh_target(raw: &str) -> bool {
    let target = raw.trim();
    if target != raw || target.is_empty() || target.len() > 1024 {
        return false;
    }
    let mut parts = target.split('@');
    let first = parts.next().unwrap_or_default();
    let second = parts.next();
    if parts.next().is_some() {
        return false;
    }
    match second {
        Some(host) => valid_ssh_user(first) && valid_ssh_host(host),
        None => valid_ssh_host(first),
    }
}

fn valid_ssh_identity_file(raw: &str) -> bool {
    !raw.is_empty()
        && raw.len() <= 4096
        && !raw.starts_with('-')
        && !has_control_character(raw)
}

fn valid_ssh_proxy_hop(raw: &str) -> bool {
    if raw.is_empty()
        || raw.starts_with('-')
        || raw.len() > 512
        || raw.chars().any(char::is_whitespace)
        || has_control_character(raw)
    {
        return false;
    }
    let destination = match raw.split_once('@') {
        Some((user, destination)) => {
            if destination.contains('@') || !valid_ssh_user(user) {
                return false;
            }
            destination
        }
        None => raw,
    };
    let (host, port) = if let Some(rest) = destination.strip_prefix('[') {
        let Some((host, tail)) = rest.split_once(']') else {
            return false;
        };
        if !valid_ssh_ipv6(host) {
            return false;
        }
        let port = if tail.is_empty() {
            None
        } else if let Some(value) = tail.strip_prefix(':') {
            Some(value)
        } else {
            return false;
        };
        (host, port)
    } else {
        match destination.matches(':').count() {
            0 => (destination, None),
            1 => {
                let (host, port) = destination.split_once(':').unwrap_or_default();
                (host, Some(port))
            }
            _ if valid_ssh_ipv6(destination) => (destination, None),
            _ => return false,
        }
    };
    let port_ok = port.is_none_or(|value| {
        value
            .parse::<u16>()
            .is_ok_and(|parsed| parsed > 0)
            && !value.starts_with('+')
    });
    port_ok && valid_ssh_host(host)
}

fn valid_ssh_proxy_jump(raw: &str) -> bool {
    if raw.is_empty() || raw.chars().any(char::is_whitespace) || raw.len() > 4096 {
        return false;
    }
    let hops: Vec<&str> = raw.split(',').collect();
    if hops.iter().any(|hop| !valid_ssh_proxy_hop(hop)) {
        return false;
    }
    !(hops.len() > 1 && hops.iter().any(|hop| hop.eq_ignore_ascii_case("none")))
}

fn validate_ssh_option(option: &str, value: &str) -> bool {
    match option {
        "-p" => value
            .parse::<u16>()
            .is_ok_and(|port| port > 0)
            && !value.starts_with('+'),
        "-l" => valid_ssh_user(value),
        "-i" => valid_ssh_identity_file(value),
        "-J" => valid_ssh_proxy_jump(value),
        _ => false,
    }
}

fn validate_ssh_args(args: &[String]) -> Result<(), String> {
    if args.is_empty() {
        return Err("ssh_open requires at least one argument".into());
    }
    let mut target_seen = false;
    let mut index = 0usize;
    while index < args.len() {
        let argument = args[index].as_str();
        if argument.is_empty() || has_control_character(argument) {
            return Err("SSH 启动参数包含空值或控制字符".into());
        }
        if target_seen {
            return Err("SSH 启动参数只能包含一个目标主机".into());
        }
        if argument == "--" {
            if index + 2 != args.len() {
                return Err("SSH 启动参数在 -- 之后只能包含一个目标主机".into());
            }
            let target = &args[index + 1];
            if !valid_ssh_target(target) {
                return Err("SSH 目标主机格式无效".into());
            }
            target_seen = true;
            break;
        }
        if !argument.starts_with('-') {
            if !valid_ssh_target(argument) {
                return Err("SSH 目标主机格式无效".into());
            }
            target_seen = true;
            index += 1;
            continue;
        }
        if SSH_SAFE_FLAGS.contains(&argument) {
            index += 1;
            continue;
        }

        let (option, value, consumed) = if matches!(argument, "-p" | "-l" | "-i" | "-J") {
            let Some(next) = args.get(index + 1) else {
                return Err(format!("SSH 参数 {argument} 缺少取值"));
            };
            (argument, next.as_str(), 2usize)
        } else if let Some(option) = ["-p", "-l", "-i", "-J"]
            .into_iter()
            .find(|candidate| argument.starts_with(candidate) && argument.len() > candidate.len())
        {
            (option, &argument[option.len()..], 1usize)
        } else {
            return Err(format!("SSH 启动参数包含未允许的选项：{argument}"));
        };
        if !validate_ssh_option(option, value) {
            return Err(format!("SSH 参数 {option} 的取值无效"));
        }
        index += consumed;
    }
    if !target_seen {
        return Err("SSH 启动参数缺少目标主机".into());
    }
    Ok(())
}

fn validate_ssh_probe_target(host: &str, port: u16) -> Result<(), String> {
    if host.is_empty() || host.contains('@') || !valid_ssh_host(host) {
        return Err("SSH 主机地址格式无效".into());
    }
    if port == 0 {
        return Err("SSH 端口必须在 1–65535 之间".into());
    }
    Ok(())
}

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
    let failed = |error: String| SshProbeResult {
        ok: false,
        banner: None,
        latency_ms: 0,
        error: Some(error),
    };
    let host = host.trim().to_string();
    let port = port.unwrap_or(22);
    if let Err(error) = validate_ssh_probe_target(&host, port) {
        return failed(error);
    }
    let timeout = Duration::from_millis(timeout_ms.unwrap_or(5000).clamp(200, 15_000));
    let start = Instant::now();
    let resolve_host = host
        .strip_prefix('[')
        .and_then(|value| value.strip_suffix(']'))
        .unwrap_or(host.as_str());
    let addr = match (resolve_host, port).to_socket_addrs() {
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
    validate_ssh_args(&args)?;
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

#[cfg(test)]
mod tests {
    use super::*;

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).to_string()).collect()
    }

    #[test]
    fn command_entrypoints_use_the_backend_validators() {
        let full = include_str!("ssh.rs");
        let source = &full[..full
            .find("#[cfg(test)]\nmod tests")
            .unwrap_or(full.len())];
        assert!(source.contains("validate_ssh_args(&args)?;"));
        assert!(source.contains("validate_ssh_probe_target(&host, port)"));
    }

    #[test]
    fn accepts_the_same_safe_ssh_argv_shapes_as_the_ui() {
        for values in [
            vec!["prod.example.com"],
            vec!["root@10.0.0.8"],
            vec!["[2001:db8::8]"],
            vec!["fe80::1%en0"],
            vec!["-p", "2200", "-i", "/tmp/key with space", "-J", "bastion", "admin@10.0.0.5"],
            vec!["-4", "-tt", "-p2200", "-lops", "-Jjump-a,ops@[2001:db8::2]:2200", "git.example.com"],
            vec!["--", "safe.example.com"],
        ] {
            assert!(
                validate_ssh_args(&args(&values)).is_ok(),
                "合法参数被拒绝: {values:?}"
            );
        }
    }

    #[test]
    fn rejects_unsafe_options_targets_and_multi_target_injection() {
        for values in [
            vec!["-oProxyCommand=touch /tmp/pwned", "unused"],
            vec!["-o", "ProxyCommand=touch /tmp/pwned", "unused"],
            vec!["-W", "evil.example:22", "host"],
            vec!["-F", "evil.conf", "host"],
            vec!["-L", "8080:127.0.0.1:80", "host"],
            vec!["-p", "host"],
            vec!["-i", "-oProxyCommand=id", "host"],
            vec!["host", "other-host"],
            vec!["--", "host", "other-host"],
            vec!["host\n-oProxyCommand=id"],
            vec!["user@-oProxyCommand=id"],
            vec!["user@host@other"],
        ] {
            assert!(
                validate_ssh_args(&args(&values)).is_err(),
                "危险参数未被拒绝: {values:?}"
            );
        }
    }

    #[test]
    fn probe_validation_rejects_injection_and_invalid_ports() {
        for host in [
            "",
            "host\n-oProxyCommand=id",
            "-oProxyCommand=id",
            "user@host",
            "host;id",
            "host:2222",
        ] {
            assert!(
                validate_ssh_probe_target(host, 22).is_err(),
                "非法探测主机未被拒绝: {host:?}"
            );
        }
        assert!(validate_ssh_probe_target("prod.example.com", 22).is_ok());
        assert!(validate_ssh_probe_target("[2001:db8::1]", 22).is_ok());
        assert!(validate_ssh_probe_target("prod.example.com", 0).is_err());
    }
}
