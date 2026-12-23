//! macOS 系统代理原配置的持久化备份与事务恢复。
//!
//! 启动抓包代理前先把原配置原子写入应用数据目录，再修改 `networksetup`。这样即使应用被
//! `SIGKILL` 或机器断电，下一次启动仍能发现待恢复状态；只有全部恢复命令成功且备份文件
//! 删除成功后，才清除内存中的待恢复标记。

use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

const RELEASE_APP_IDENTIFIER: &str = "ai.openlumind";
const BACKUP_FILE_NAME: &str = "system-proxy-backup.json";
const MAX_BACKUP_BYTES: u64 = 64 * 1024;
const SYSTEM_PROXY_COMMAND_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub(super) struct SystemProxyBackup {
    pub(super) service: String,
    pub(super) http_on: bool,
    pub(super) http_server: String,
    pub(super) http_port: String,
    pub(super) https_on: bool,
    pub(super) https_server: String,
    pub(super) https_port: String,
}

static SYSTEM_PROXY_BACKUP: Mutex<Option<SystemProxyBackup>> = Mutex::new(None);
static SYSTEM_PROXY_OPERATION: once_cell::sync::Lazy<Mutex<()>> =
    once_cell::sync::Lazy::new(|| Mutex::new(()));
static TEMP_FILE_SEQUENCE: AtomicU64 = AtomicU64::new(0);

fn run_bounded_with_timeout(
    mut command: Command,
    label: &str,
    timeout: Duration,
) -> Result<Output, String> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let child = command
        .spawn()
        .map_err(|error| format!("{label} 启动失败：{error}"))?;
    crate::env_probe::wait_with_timeout_pub(child, timeout).ok_or_else(|| {
        format!(
            "{label} 超时（{:.1} 秒），系统代理状态未确认",
            timeout.as_secs_f64()
        )
    })
}

fn run_bounded(command: Command, label: &str) -> Result<Output, String> {
    run_bounded_with_timeout(command, label, SYSTEM_PROXY_COMMAND_TIMEOUT)
}

fn require_successful_output(output: Output, label: &str) -> Result<String, String> {
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let status = output
        .status
        .code()
        .map(|code| format!("退出码 {code}"))
        .unwrap_or_else(|| "被信号终止".to_string());
    if stderr.is_empty() {
        Err(format!("{label} 失败（{status}）"))
    } else {
        Err(format!("{label} 失败（{status}）：{stderr}"))
    }
}

fn run_checked_text(command: Command, label: &str) -> Result<String, String> {
    let output = run_bounded(command, label)?;
    require_successful_output(output, label)
}

fn networksetup(args: &[&str]) -> Result<String, String> {
    let mut command = crate::process_util::command("networksetup");
    command.args(args);
    run_checked_text(command, "networksetup")
}

fn parse_proxy_readout(text: &str) -> (bool, String, String) {
    let field = |key: &str| -> String {
        text.lines()
            .find_map(|line| line.strip_prefix(key))
            .map(|value| value.trim_start_matches(':').trim().to_string())
            .unwrap_or_default()
    };
    (
        field("Enabled").eq_ignore_ascii_case("yes"),
        field("Server"),
        field("Port"),
    )
}

fn parse_proxy_readout_usable(text: &str) -> bool {
    let has = |key: &str| {
        text.lines()
            .any(|line| line.trim_start().starts_with(&format!("{key}:")))
    };
    if !has("Enabled") || !has("Server") || !has("Port") {
        return false;
    }
    let (enabled, server, port) = parse_proxy_readout(text);
    if enabled {
        !server.is_empty() && valid_port(&port)
    } else {
        server.is_empty() || server.trim().is_empty() || valid_port(&port)
    }
}

fn valid_port(port: &str) -> bool {
    !port.is_empty()
        && port.bytes().all(|byte| byte.is_ascii_digit())
        && port.parse::<u16>().is_ok_and(|value| value > 0)
}

fn safe_field(value: &str, max_len: usize) -> bool {
    !value.is_empty()
        && value.len() <= max_len
        && !value.starts_with('-')
        && !value
            .chars()
            .any(|ch| ch.is_control() || ch == '\r' || ch == '\n')
}

fn validate_backup(backup: &SystemProxyBackup) -> Result<(), String> {
    if !safe_field(&backup.service, 256) {
        return Err("持久化系统代理备份含无效的网络服务名".into());
    }
    for (name, enabled, server, port) in [
        ("HTTP", backup.http_on, backup.http_server.as_str(), backup.http_port.as_str()),
        ("HTTPS", backup.https_on, backup.https_server.as_str(), backup.https_port.as_str()),
    ] {
        if !server.is_empty() && !safe_field(server, 512) {
            return Err(format!("持久化系统代理备份含无效的 {name} 地址"));
        }
        if (enabled || !server.is_empty()) && !valid_port(port) {
            return Err(format!("持久化系统代理备份含无效的 {name} 端口"));
        }
    }
    Ok(())
}

fn restore_channel<F>(
    run: &mut F,
    service: &str,
    name: &str,
    enabled: bool,
    server: &str,
    port: &str,
    set_proxy: &str,
    set_state: &str,
    errors: &mut Vec<String>,
) where
    F: FnMut(&[&str]) -> Result<String, String>,
{
    if !server.is_empty() {
        if let Err(error) = run(&[set_proxy, service, server, port]) {
            errors.push(format!("恢复 {name} 代理地址失败：{error}"));
        }
    }
    let state = if enabled { "on" } else { "off" };
    if let Err(error) = run(&[set_state, service, state]) {
        errors.push(format!("恢复 {name} 代理开关失败：{error}"));
    }
}

fn restore_backup_with<F>(backup: &SystemProxyBackup, mut run: F) -> Result<(), String>
where
    F: FnMut(&[&str]) -> Result<String, String>,
{
    validate_backup(backup)?;
    let service = backup.service.as_str();
    let mut errors = Vec::new();
    restore_channel(
        &mut run,
        service,
        "HTTP",
        backup.http_on,
        &backup.http_server,
        &backup.http_port,
        "-setwebproxy",
        "-setwebproxystate",
        &mut errors,
    );
    restore_channel(
        &mut run,
        service,
        "HTTPS",
        backup.https_on,
        &backup.https_server,
        &backup.https_port,
        "-setsecurewebproxy",
        "-setsecurewebproxystate",
        &mut errors,
    );
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("；"))
    }
}

fn backup_path_for_home(home: &Path, next: bool) -> PathBuf {
    let identifier = if next {
        crate::runtime_profile::NEXT_ID
    } else {
        RELEASE_APP_IDENTIFIER
    };
    home
        .join("Library")
        .join("Application Support")
        .join(identifier)
        .join(BACKUP_FILE_NAME)
}

fn default_backup_path() -> Result<PathBuf, String> {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| "无法解析应用数据目录：HOME 未设置".to_string())?;
    Ok(backup_path_for_home(
        &home,
        crate::runtime_profile::is_next(),
    ))
}

fn atomic_temp_path(path: &Path) -> PathBuf {
    let sequence = TEMP_FILE_SEQUENCE.fetch_add(1, Ordering::Relaxed);
    let file_name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or(BACKUP_FILE_NAME);
    path.with_file_name(format!(
        ".{file_name}.tmp-{}-{sequence}",
        std::process::id()
    ))
}

fn persist_backup(path: &Path, backup: &SystemProxyBackup) -> Result<(), String> {
    validate_backup(backup)?;
    let parent = path
        .parent()
        .ok_or_else(|| "系统代理备份路径缺少父目录".to_string())?;
    fs::create_dir_all(parent).map_err(|error| format!("创建系统代理备份目录失败：{error}"))?;
    let metadata = fs::symlink_metadata(parent)
        .map_err(|error| format!("检查系统代理备份目录失败：{error}"))?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err("系统代理备份目录不是安全的普通目录".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(parent, fs::Permissions::from_mode(0o700))
            .map_err(|error| format!("收紧系统代理备份目录权限失败：{error}"))?;
    }

    let payload =
        serde_json::to_vec_pretty(backup).map_err(|error| format!("序列化系统代理备份失败：{error}"))?;
    let temporary = atomic_temp_path(path);
    let write_result = (|| -> Result<(), String> {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&temporary)
            .map_err(|error| format!("创建系统代理备份临时文件失败：{error}"))?;
        file.write_all(&payload)
            .map_err(|error| format!("写入系统代理备份失败：{error}"))?;
        file.sync_all()
            .map_err(|error| format!("同步系统代理备份失败：{error}"))?;
        fs::rename(&temporary, path).map_err(|error| format!("提交系统代理备份失败：{error}"))?;
        #[cfg(unix)]
        {
            fs::File::open(parent)
                .and_then(|directory| directory.sync_all())
                .map_err(|error| format!("同步系统代理备份目录失败：{error}"))?;
        }
        Ok(())
    })();
    if write_result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    write_result
}

fn load_backup(path: &Path) -> Result<Option<SystemProxyBackup>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("读取系统代理备份元数据失败：{error}")),
    };
    if metadata.file_type().is_symlink() || !metadata.is_file() {
        return Err("系统代理备份不是普通文件，拒绝读取".into());
    }
    if metadata.len() > MAX_BACKUP_BYTES {
        return Err("系统代理备份超过安全大小限制".into());
    }
    let raw = fs::read_to_string(path).map_err(|error| format!("读取系统代理备份失败：{error}"))?;
    let backup: SystemProxyBackup =
        serde_json::from_str(&raw).map_err(|error| format!("解析系统代理备份失败：{error}"))?;
    validate_backup(&backup)?;
    Ok(Some(backup))
}

fn hydrate_memory(slot: &Mutex<Option<SystemProxyBackup>>, path: &Path) -> Result<bool, String> {
    let mut memory = slot
        .lock()
        .map_err(|error| format!("读取系统代理备份失败：{error}"))?;
    if memory.is_some() {
        return Ok(true);
    }
    let Some(backup) = load_backup(path)? else {
        return Ok(false);
    };
    *memory = Some(backup);
    Ok(true)
}

fn clear_backup(slot: &Mutex<Option<SystemProxyBackup>>, path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("删除已恢复的系统代理备份失败：{error}")),
    }
    *slot
        .lock()
        .map_err(|error| format!("清除系统代理备份失败：{error}"))? = None;
    Ok(())
}

fn restore_slot_with_path<F>(
    slot: &Mutex<Option<SystemProxyBackup>>,
    path: &Path,
    run: F,
) -> Result<bool, String>
where
    F: FnMut(&[&str]) -> Result<String, String>,
{
    let memory = slot
        .lock()
        .map_err(|error| format!("读取系统代理备份失败：{error}"))?
        .clone();
    let backup = match memory {
        Some(backup) => Some(backup),
        None => load_backup(path)?,
    };
    let Some(backup) = backup else {
        return Ok(false);
    };
    restore_backup_with(&backup, run)?;
    clear_backup(slot, path)?;
    Ok(true)
}

fn apply_capture_proxy_with<F>(service: &str, port: u16, run: &mut F) -> Result<(), String>
where
    F: FnMut(&[&str]) -> Result<String, String>,
{
    let port = port.to_string();
    run(&["-setwebproxy", service, "127.0.0.1", &port])?;
    run(&["-setsecurewebproxy", service, "127.0.0.1", &port])?;
    run(&["-setwebproxystate", service, "on"])?;
    run(&["-setsecurewebproxystate", service, "on"])?;
    Ok(())
}

fn enable_capture_proxy_with_path<F>(
    slot: &Mutex<Option<SystemProxyBackup>>,
    path: &Path,
    service: &str,
    port: u16,
    mut run: F,
) -> Result<(), String>
where
    F: FnMut(&[&str]) -> Result<String, String>,
{
    if port == 0 {
        return Err("系统代理端口必须在 1–65535 之间".into());
    }
    let memory_pending = slot
        .lock()
        .map_err(|error| format!("读取系统代理备份失败：{error}"))?
        .is_some();
    if memory_pending || path.exists() {
        return Err(
            "系统代理仍处于待恢复状态；请先关闭系统代理或重试恢复，再重新开启".into(),
        );
    }

    let http = run(&["-getwebproxy", service])?;
    if !parse_proxy_readout_usable(&http) {
        return Err("读取 HTTP 系统代理状态失败：networksetup 输出缺少必要字段".into());
    }
    let https = run(&["-getsecurewebproxy", service])?;
    if !parse_proxy_readout_usable(&https) {
        return Err("读取 HTTPS 系统代理状态失败：networksetup 输出缺少必要字段".into());
    }
    let (http_on, http_server, http_port) = parse_proxy_readout(&http);
    let (https_on, https_server, https_port) = parse_proxy_readout(&https);
    let backup = SystemProxyBackup {
        service: service.to_string(),
        http_on,
        http_server,
        http_port,
        https_on,
        https_server,
        https_port,
    };
    persist_backup(path, &backup)?;
    *slot
        .lock()
        .map_err(|error| format!("保存系统代理备份失败：{error}"))? = Some(backup);

    if let Err(write_error) = apply_capture_proxy_with(service, port, &mut run) {
        return match restore_slot_with_path(slot, path, run) {
            Ok(_) => Err(format!("设置系统代理失败：{write_error}；已恢复原代理")),
            Err(rollback_error) => Err(format!(
                "设置系统代理失败：{write_error}；回滚失败：{rollback_error}"
            )),
        };
    }
    Ok(())
}

fn parse_default_route_interface(text: &str) -> Result<String, String> {
    let interface = text
        .lines()
        .find_map(|line| {
            let trimmed = line.trim();
            let (key, value) = trimmed.split_once(':')?;
            (key.trim() == "interface").then(|| value.trim().to_string())
        })
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "解析默认路由失败：route get default 输出缺少非空 interface".to_string())?;
    if !safe_field(&interface, 64) {
        return Err("解析默认路由失败：interface 字段无效".into());
    }
    Ok(interface)
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedServiceHeader {
    name: String,
    disabled: bool,
}

fn parse_service_header(line: &str) -> Option<ParsedServiceHeader> {
    let trimmed = line.trim();
    let (disabled, candidate) = match trimmed.strip_prefix('*') {
        Some(rest) => (true, rest.trim_start()),
        None => (false, trimmed),
    };
    let rest = candidate.strip_prefix('(')?;
    let (index, name) = rest.split_once(") ")?;
    if index.is_empty() || !index.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    let name = name.trim();
    (!name.is_empty()).then(|| ParsedServiceHeader {
        name: name.to_string(),
        disabled,
    })
}

fn parse_device_field(line: &str) -> Option<&str> {
    let trimmed = line.trim();
    let inner = trimmed.strip_prefix('(')?.strip_suffix(')')?;
    let (_, device) = inner.rsplit_once("Device:")?;
    let device = device.trim();
    (!device.is_empty()).then_some(device)
}

fn parse_service_for_interface(text: &str, interface: &str) -> Result<String, String> {
    if text.trim().is_empty() {
        return Err("解析默认网络服务失败：networksetup 输出为空".into());
    }
    let mut pending_service: Option<ParsedServiceHeader> = None;
    let mut matched_service: Option<String> = None;
    let mut disabled_matches: Vec<String> = Vec::new();
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(service) = parse_service_header(line) {
            if !safe_field(&service.name, 256) {
                return Err("解析默认网络服务失败：网络服务名无效".into());
            }
            if let Some(unpaired) = pending_service.take() {
                return Err(format!(
                    "解析默认网络服务失败：服务 {} 缺少 Device 行",
                    unpaired.name
                ));
            }
            pending_service = Some(service);
            continue;
        }
        if let Some(device) = parse_device_field(line) {
            let Some(service) = pending_service.take() else {
                return Err(format!(
                    "解析默认网络服务失败：Device 行 {device} 前缺少服务头"
                ));
            };
            if device != interface {
                continue;
            }
            if service.disabled {
                disabled_matches.push(service.name);
            } else {
                let current = service.name;
                if let Some(previous) = matched_service.replace(current.clone()) {
                    return Err(format!(
                        "解析默认网络服务失败：默认路由接口 {interface} 同时匹配多个启用的网络服务（{previous}、{current}）"
                    ));
                }
            }
            continue;
        }
        if trimmed.starts_with('*') || trimmed.starts_with('(') {
            return Err(format!(
                "解析默认网络服务失败：无法识别的 networksetup 服务项：{trimmed}"
            ));
        }
    }
    if let Some(service) = matched_service {
        return Ok(service);
    }
    if !disabled_matches.is_empty() {
        return Err(format!(
            "解析默认网络服务失败：默认路由接口 {interface} 仅匹配到已停用服务 {}",
            disabled_matches.join("、")
        ));
    }
    Err(format!(
        "解析默认网络服务失败：找不到与默认路由接口 {interface} 精确匹配的网络服务"
    ))
}

fn resolve_primary_service_with<FR, FL>(mut route: FR, mut list: FL) -> Result<String, String>
where
    FR: FnMut() -> Result<String, String>,
    FL: FnMut() -> Result<String, String>,
{
    let route_text = route()?;
    let interface = parse_default_route_interface(&route_text)?;
    let list_text = list()?;
    parse_service_for_interface(&list_text, &interface)
}

fn primary_service() -> Result<String, String> {
    resolve_primary_service_with(
        || {
            let mut command = crate::process_util::command("route");
            command.args(["get", "default"]);
            run_checked_text(command, "route get default")
        },
        || {
            let mut command = crate::process_util::command("networksetup");
            command.args(["-listnetworkserviceorder"]);
            run_checked_text(command, "networksetup -listnetworkserviceorder")
        },
    )
}

fn set_system_proxy_with<FS, FR>(
    slot: &Mutex<Option<SystemProxyBackup>>,
    path: &Path,
    enable: bool,
    port: u16,
    mut resolve_service: FS,
    run: FR,
) -> Result<(), String>
where
    FS: FnMut() -> Result<String, String>,
    FR: FnMut(&[&str]) -> Result<String, String>,
{
    if !enable {
        restore_slot_with_path(slot, path, run)?;
        return Ok(());
    }
    let service = resolve_service()?;
    enable_capture_proxy_with_path(slot, path, &service, port, run)
}

pub(super) fn set_system_proxy(enable: bool, port: u16) -> Result<(), String> {
    let _operation = SYSTEM_PROXY_OPERATION
        .lock()
        .map_err(|error| format!("系统代理操作锁失效：{error}"))?;
    let path = default_backup_path()?;
    set_system_proxy_with(
        &SYSTEM_PROXY_BACKUP,
        &path,
        enable,
        port,
        primary_service,
        networksetup,
    )
}

pub(super) fn restore_system_proxy() -> Result<bool, String> {
    let _operation = SYSTEM_PROXY_OPERATION
        .lock()
        .map_err(|error| format!("系统代理操作锁失效：{error}"))?;
    let path = default_backup_path()?;
    restore_slot_with_path(&SYSTEM_PROXY_BACKUP, &path, networksetup)
}

fn pending_restore_with(
    slot: &Mutex<Option<SystemProxyBackup>>,
    path: &Path,
    operation: &Mutex<()>,
) -> bool {
    // 恢复事务进行中时保守报告“仍待恢复”，绝不从磁盘读取旧备份再覆盖事务刚清掉的内存槽。
    // 使用 try_lock 是为了让状态查询保持非阻塞；等事务结束后下一次查询会得到确定结果。
    let Ok(_operation) = operation.try_lock() else {
        return true;
    };
    hydrate_memory(slot, path).unwrap_or(true)
}

pub(super) fn pending_restore() -> bool {
    let Ok(path) = default_backup_path() else {
        return true;
    };
    pending_restore_with(
        &SYSTEM_PROXY_BACKUP,
        &path,
        &SYSTEM_PROXY_OPERATION,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(tag: &str) -> Self {
            let nonce = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let path = std::env::temp_dir().join(format!(
                "ol-proxy-backup-{tag}-{}-{nonce}",
                std::process::id()
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }

        fn backup_path(&self) -> PathBuf {
            self.0.join(BACKUP_FILE_NAME)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn backup(http_on: bool, https_on: bool) -> SystemProxyBackup {
        SystemProxyBackup {
            service: "Wi-Fi".into(),
            http_on,
            http_server: if http_on {
                "corp-http.example".into()
            } else {
                String::new()
            },
            http_port: if http_on { "8080".into() } else { "0".into() },
            https_on,
            https_server: if https_on {
                "corp-https.example".into()
            } else {
                String::new()
            },
            https_port: if https_on { "8443".into() } else { "0".into() },
        }
    }

    fn args_text(args: &[&str]) -> String {
        args.join(" ")
    }

    #[test]
    fn runtime_commands_use_the_persistent_path_core() {
        let full = include_str!("proxy_backup.rs");
        let source = &full[..full
            .find("#[cfg(test)]\nmod tests")
            .unwrap_or(full.len())];
        assert!(source.contains("let path = default_backup_path()?;"));
        assert!(source.contains("enable_capture_proxy_with_path("));
        assert!(source.contains("restore_slot_with_path(&SYSTEM_PROXY_BACKUP"));
    }

    #[test]
    fn backup_path_is_partitioned_by_release_and_next_identifiers() {
        let home = Path::new("/tmp/isolated-home");
        assert_eq!(
            backup_path_for_home(home, false),
            home.join("Library/Application Support/ai.openlumind/system-proxy-backup.json")
        );
        assert_eq!(
            backup_path_for_home(home, true),
            home.join("Library/Application Support/ai.openlumind.next/system-proxy-backup.json")
        );
    }

    fn ready_runner(
        calls: &RefCell<Vec<String>>,
    ) -> impl FnMut(&[&str]) -> Result<String, String> + '_ {
        move |args| {
            calls.borrow_mut().push(args_text(args));
            match args.first().copied() {
                Some("-getwebproxy") => Ok(
                    "Enabled: Yes\nServer: corp-http.example\nPort: 3128\n".into(),
                ),
                Some("-getsecurewebproxy") => {
                    Ok("Enabled: Yes\nServer: corp-https.example\nPort: 8443\n".into())
                }
                _ => Ok(String::new()),
            }
        }
    }

    #[test]
    fn parses_enabled_disabled_and_missing_fields() {
        let enabled = "Enabled: Yes\nServer: proxy.corp.example\nPort: 8080\n";
        assert_eq!(
            parse_proxy_readout(enabled),
            (
                true,
                "proxy.corp.example".to_string(),
                "8080".to_string()
            )
        );
        assert!(parse_proxy_readout_usable(enabled));
        let disabled =
            "Enabled: No\nServer: corp.proxy.example\nPort: 3128\nAuthenticated Proxy Enabled: 0\n";
        assert_eq!(
            parse_proxy_readout(disabled),
            (false, "corp.proxy.example".to_string(), "3128".to_string())
        );
        assert!(parse_proxy_readout_usable(disabled));
        assert_eq!(
            parse_proxy_readout(""),
            (false, String::new(), String::new())
        );
        assert!(!parse_proxy_readout_usable(""));
        assert!(!parse_proxy_readout_usable(
            "Enabled: Yes\nServer: \nPort: 8080\n"
        ));
    }

    #[test]
    fn restore_recreates_disabled_but_saved_address_before_switching_off() {
        let backup = SystemProxyBackup {
            service: "Wi-Fi".into(),
            http_on: false,
            http_server: "corp-http.example".into(),
            http_port: "3128".into(),
            https_on: false,
            https_server: "corp-https.example".into(),
            https_port: "8443".into(),
        };
        let calls = RefCell::new(Vec::new());
        restore_backup_with(&backup, |args| {
            calls.borrow_mut().push(args_text(args));
            Ok(String::new())
        })
        .unwrap();
        assert_eq!(
            *calls.borrow(),
            vec![
                "-setwebproxy Wi-Fi corp-http.example 3128",
                "-setwebproxystate Wi-Fi off",
                "-setsecurewebproxy Wi-Fi corp-https.example 8443",
                "-setsecurewebproxystate Wi-Fi off",
            ]
        );
    }

    #[test]
    fn restore_runs_both_channels_and_keeps_backup_after_failure() {
        let temp = TempDir::new("restore-failure");
        let path = temp.backup_path();
        let slot = Mutex::new(None);
        persist_backup(&path, &backup(true, true)).unwrap();
        let calls = RefCell::new(Vec::new());
        let result = restore_slot_with_path(&slot, &path, |args| {
            calls.borrow_mut().push(args_text(args));
            if args.first() == Some(&"-setsecurewebproxy") {
                Err("networksetup write failed".into())
            } else {
                Ok(String::new())
            }
        });
        assert!(result.is_err());
        assert_eq!(calls.borrow().len(), 4);
        assert!(path.is_file(), "恢复失败必须保留持久化备份供重启后重试");
        let retry = restore_slot_with_path(&slot, &path, |args| {
            calls.borrow_mut().push(args_text(args));
            Ok(String::new())
        });
        assert_eq!(retry.unwrap(), true);
        assert!(!path.exists());
        assert!(slot.lock().unwrap().is_none());
    }

    #[test]
    fn persisted_backup_is_discoverable_after_process_state_is_lost() {
        let temp = TempDir::new("crash-recovery");
        let path = temp.backup_path();
        let first_process = Mutex::new(None);
        let calls = RefCell::new(Vec::new());
        enable_capture_proxy_with_path(
            &first_process,
            &path,
            "Wi-Fi",
            8899,
            ready_runner(&calls),
        )
        .unwrap();
        assert!(path.is_file());

        // 模拟新进程：旧内存槽完全丢失，只能从应用数据目录恢复。
        let next_process = Mutex::new(None);
        assert!(hydrate_memory(&next_process, &path).unwrap());
        let restored = RefCell::new(Vec::new());
        restore_slot_with_path(&next_process, &path, |args| {
            restored.borrow_mut().push(args_text(args));
            Ok(String::new())
        })
        .unwrap();
        assert!(restored.borrow().iter().any(|call| call.contains("corp-http.example 3128")));
        assert!(!path.exists());
    }

    #[test]
    fn pending_restore_does_not_hydrate_stale_disk_state_during_a_transaction() {
        let temp = TempDir::new("pending-transaction");
        let path = temp.backup_path();
        persist_backup(&path, &backup(true, true)).unwrap();
        let slot = Mutex::new(None);
        let operation = Mutex::new(());

        let guard = operation.lock().unwrap();
        assert!(
            pending_restore_with(&slot, &path, &operation),
            "事务进行中必须保守报告待恢复"
        );
        assert!(
            slot.lock().unwrap().is_none(),
            "事务进行中不得把旧磁盘备份灌回内存槽"
        );

        // 模拟事务完成：先清磁盘，再释放事务锁。
        fs::remove_file(&path).unwrap();
        drop(guard);
        assert!(
            !pending_restore_with(&slot, &path, &operation),
            "事务结束后应读取确定的新状态"
        );
        assert!(slot.lock().unwrap().is_none());
    }

    #[test]
    fn bounded_command_preserves_output_and_nonzero_exit_status() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "printf ok; printf err >&2; exit 7"]);
        let out = run_bounded_with_timeout(command, "fixture", Duration::from_secs(2)).unwrap();
        assert_eq!(out.status.code(), Some(7));
        assert_eq!(out.stdout, b"ok");
        assert_eq!(out.stderr, b"err");
    }

    #[test]
    fn bounded_command_kills_and_reports_a_hung_process() {
        let started = std::time::Instant::now();
        let mut command = Command::new("/bin/sleep");
        command.arg("3");
        let error =
            run_bounded_with_timeout(command, "networksetup", Duration::from_millis(150))
                .expect_err("挂住的命令必须超时返回");
        assert!(error.contains("networksetup 超时"), "{error}");
        assert!(error.contains("状态未确认"), "{error}");
        assert!(
            started.elapsed() < Duration::from_secs(2),
            "超时控制没有及时生效"
        );
    }

    fn fixture_command(script: &str) -> Command {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]);
        command
    }

    fn fixture_output(script: &str) -> Output {
        run_bounded_with_timeout(
            fixture_command(script),
            "fixture",
            Duration::from_secs(2),
        )
        .unwrap()
    }

    fn route_fixture(interface: &str) -> String {
        format!(
            "   route to: default\ninterface: {interface}\n    gateway: 192.0.2.1\n"
        )
    }

    fn service_order_fixture(entries: &[(&str, &str)]) -> String {
        let mut text = String::from("An asterisk (*) denotes that a network service is disabled.\n");
        for (index, (service, device)) in entries.iter().enumerate() {
            text.push_str(&format!(
                "({}) {service}\n(Hardware Port: {service}, Device: {device})\n",
                index + 1
            ));
        }
        text
    }

    #[test]
    fn checked_command_rejects_nonzero_exit_without_losing_status_or_stderr() {
        let output = fixture_output("printf partial; printf route-down >&2; exit 7");
        let error = require_successful_output(output, "route get default").unwrap_err();
        assert!(error.contains("route get default 失败"), "{error}");
        assert!(error.contains("退出码 7"), "{error}");
        assert!(error.contains("route-down"), "{error}");
    }

    #[test]
    fn primary_service_propagates_route_and_networksetup_command_failures() {
        let route_failure = run_checked_text(
            fixture_command("printf route-down >&2; exit 7"),
            "route get default",
        );
        let route_error = resolve_primary_service_with(
            || route_failure.clone(),
            || panic!("route 失败后不得继续查询网络服务"),
        )
        .unwrap_err();
        assert!(route_error.contains("route get default 失败"), "{route_error}");
        assert!(route_error.contains("退出码 7"), "{route_error}");

        let list_failure = run_checked_text(
            fixture_command("printf service-order-down >&2; exit 4"),
            "networksetup -listnetworkserviceorder",
        );
        let list_error = resolve_primary_service_with(
            || Ok(route_fixture("en0")),
            || list_failure.clone(),
        )
        .unwrap_err();
        assert!(
            list_error.contains("networksetup -listnetworkserviceorder 失败"),
            "{list_error}"
        );
        assert!(list_error.contains("退出码 4"), "{list_error}");
    }

    #[test]
    fn primary_service_rejects_empty_route_and_network_service_output() {
        let empty_route = resolve_primary_service_with(
            || Ok(String::new()),
            || panic!("route 缺少 interface 时不得继续查询网络服务"),
        )
        .unwrap_err();
        assert!(empty_route.contains("缺少非空 interface"), "{empty_route}");

        let empty_list = resolve_primary_service_with(
            || Ok(route_fixture("en0")),
            || Ok("  \n".into()),
        )
        .unwrap_err();
        assert!(empty_list.contains("networksetup 输出为空"), "{empty_list}");
    }

    #[test]
    fn primary_service_requires_an_exact_interface_mapping() {
        let list = service_order_fixture(&[("Wi-Fi", "en10"), ("Thunderbolt", "en0")]);
        let error = resolve_primary_service_with(
            || Ok(route_fixture("en1")),
            || Ok(list.clone()),
        )
        .unwrap_err();
        assert!(error.contains("en1"), "{error}");
        assert!(error.contains("精确匹配"), "{error}");

        let missing_interface = resolve_primary_service_with(
            || Ok(route_fixture("en0")),
            || Ok("(1) Wi-Fi\n(Hardware Port: Wi-Fi, Device: en10)\n".into()),
        )
        .unwrap_err();
        assert!(missing_interface.contains("精确匹配"), "{missing_interface}");
    }

    #[test]
    fn primary_service_does_not_reuse_a_previous_service_for_a_starred_entry() {
        let list = "(1) Wi-Fi\n(Hardware Port: Wi-Fi, Device: en0)\n\
                    * (2) USB 10/100/1000 LAN\n\
                    (Hardware Port: USB 10/100/1000 LAN, Device: en5)\n\
                    (3) Thunderbolt Ethernet\n\
                    (Hardware Port: Thunderbolt Ethernet, Device: en7)\n";
        let disabled = resolve_primary_service_with(
            || Ok(route_fixture("en5")),
            || Ok(list.to_string()),
        )
        .unwrap_err();
        assert!(disabled.contains("USB 10/100/1000 LAN"), "{disabled}");
        assert!(disabled.contains("已停用"), "{disabled}");

        let later_active =
            resolve_primary_service_with(|| Ok(route_fixture("en7")), || Ok(list.to_string()))
                .unwrap();
        assert_eq!(later_active, "Thunderbolt Ethernet");
    }

    #[test]
    fn primary_service_rejects_orphaned_or_ambiguous_device_mappings() {
        let orphaned = resolve_primary_service_with(
            || Ok(route_fixture("en0")),
            || Ok("(Hardware Port: Wi-Fi, Device: en0)\n".into()),
        )
        .unwrap_err();
        assert!(orphaned.contains("前缺少服务头"), "{orphaned}");

        let ambiguous = resolve_primary_service_with(
            || Ok(route_fixture("en0")),
            || {
                Ok(service_order_fixture(&[
                    ("Wi-Fi", "en0"),
                    ("USB Ethernet", "en0"),
                ]))
            },
        )
        .unwrap_err();
        assert!(ambiguous.contains("多个启用的网络服务"), "{ambiguous}");
        assert!(ambiguous.contains("Wi-Fi"), "{ambiguous}");
        assert!(ambiguous.contains("USB Ethernet"), "{ambiguous}");
    }

    #[test]
    fn primary_service_rejects_unrecognized_service_like_rows() {
        let error = resolve_primary_service_with(
            || Ok(route_fixture("en5")),
            || {
                Ok(
                    "(1) Wi-Fi\n(Hardware Port: Wi-Fi, Device: en0)\n\
                     * (not-a-number) Broken\n(Hardware Port: Broken, Device: en5)\n"
                        .into(),
                )
            },
        )
        .unwrap_err();
        assert!(error.contains("无法识别的 networksetup 服务项"), "{error}");
    }

    #[test]
    fn primary_service_maps_non_wifi_interface_to_its_exact_service_name() {
        let list = service_order_fixture(&[
            ("Wi-Fi", "en0"),
            ("USB 10/100/1000 LAN", "en5"),
            ("Thunderbolt Ethernet", "en7"),
        ]);
        let service = resolve_primary_service_with(
            || Ok(route_fixture("en5")),
            || Ok(list.clone()),
        )
        .unwrap();
        assert_eq!(service, "USB 10/100/1000 LAN");
    }

    #[test]
    fn primary_service_failure_does_not_create_backup_or_write_system_proxy() {
        let temp = TempDir::new("primary-service-failure");
        let path = temp.backup_path();
        let slot = Mutex::new(None);
        let error = set_system_proxy_with(
            &slot,
            &path,
            true,
            8899,
            || Err("解析默认网络服务失败：找不到精确匹配项".into()),
            |_| panic!("主服务解析失败后不得调用 networksetup 写入系统代理"),
        )
        .unwrap_err();
        assert!(error.contains("找不到精确匹配项"), "{error}");
        assert!(!path.exists());
        assert!(slot.lock().unwrap().is_none());
    }

    #[test]
    fn invalid_service_name_is_rejected_before_any_networksetup_call() {
        let temp = TempDir::new("invalid-service-name");
        let path = temp.backup_path();
        let slot = Mutex::new(None);
        let error = set_system_proxy_with(
            &slot,
            &path,
            true,
            8899,
            || {
                resolve_primary_service_with(
                    || Ok(route_fixture("en0")),
                    || {
                        Ok(
                            "(1) -option-like-service\n\
                             (Hardware Port: Ethernet, Device: en0)\n"
                                .into(),
                        )
                    },
                )
            },
            |_| panic!("服务名校验失败后不得调用任何 networksetup 读写命令"),
        )
        .unwrap_err();
        assert!(error.contains("网络服务名无效"), "{error}");
        assert!(!path.exists());
        assert!(slot.lock().unwrap().is_none());
    }

    #[test]
    fn enable_reads_original_state_before_persisting_and_writing_capture_proxy() {
        let temp = TempDir::new("enable-order");
        let path = temp.backup_path();
        let slot = Mutex::new(None);
        let calls = RefCell::new(Vec::new());
        enable_capture_proxy_with_path(
            &slot,
            &path,
            "Wi-Fi",
            8080,
            ready_runner(&calls),
        )
        .unwrap();
        let recorded = calls.borrow();
        assert!(recorded[0].starts_with("-getwebproxy Wi-Fi"));
        assert!(recorded[1].starts_with("-getsecurewebproxy Wi-Fi"));
        assert!(recorded[2..]
            .iter()
            .all(|line| line.contains("127.0.0.1 8080") || line.ends_with(" on")));
        let saved = load_backup(&path).unwrap().unwrap();
        assert_eq!(saved.service, "Wi-Fi");
        assert!(saved.http_on);
        assert_eq!(saved.http_server, "corp-http.example");
        assert_eq!(saved.http_port, "3128");
        assert!(saved.https_on);
        assert_eq!(saved.https_server, "corp-https.example");
        assert_eq!(saved.https_port, "8443");
    }

    #[test]
    fn malformed_readout_does_not_create_backup_or_write_system_state() {
        let temp = TempDir::new("malformed");
        let path = temp.backup_path();
        let slot = Mutex::new(None);
        let calls = RefCell::new(Vec::new());
        let error = enable_capture_proxy_with_path(&slot, &path, "Wi-Fi", 8080, |args| {
            calls.borrow_mut().push(args_text(args));
            Ok("garbage".into())
        })
        .unwrap_err();
        assert!(error.contains("输出缺少必要字段"));
        assert_eq!(calls.borrow().len(), 1);
        assert!(!path.exists());
        assert!(slot.lock().unwrap().is_none());
    }

    #[test]
    fn partial_enable_failure_rolls_back_and_removes_backup() {
        let temp = TempDir::new("rollback-ok");
        let path = temp.backup_path();
        let slot = Mutex::new(None);
        let calls = RefCell::new(Vec::new());
        let error = enable_capture_proxy_with_path(&slot, &path, "Wi-Fi", 8080, |args| {
            calls.borrow_mut().push(args_text(args));
            match args.first().copied() {
                Some("-getwebproxy" | "-getsecurewebproxy") => {
                    Ok("Enabled: No\nServer: \nPort: 0\n".into())
                }
                Some("-setsecurewebproxy") => Err("secure write failed".into()),
                _ => Ok(String::new()),
            }
        })
        .unwrap_err();
        assert!(error.contains("已恢复原代理"), "{error}");
        assert!(!path.exists());
        assert!(slot.lock().unwrap().is_none());
        assert!(calls
            .borrow()
            .last()
            .unwrap()
            .contains("-setsecurewebproxystate Wi-Fi off"));
    }

    #[test]
    fn failed_rollback_keeps_memory_and_disk_backup_for_retry() {
        let temp = TempDir::new("rollback-fail");
        let path = temp.backup_path();
        let slot = Mutex::new(None);
        let error = enable_capture_proxy_with_path(&slot, &path, "Wi-Fi", 8080, |args| {
            match args.first().copied() {
                Some("-getwebproxy" | "-getsecurewebproxy") => {
                    Ok("Enabled: No\nServer: \nPort: 0\n".into())
                }
                Some("-setsecurewebproxy") => Err("secure write failed".into()),
                Some("-setsecurewebproxystate") => Err("rollback off failed".into()),
                _ => Ok(String::new()),
            }
        })
        .unwrap_err();
        assert!(error.contains("回滚失败"), "{error}");
        assert!(slot.lock().unwrap().is_some());
        assert!(path.is_file());
    }

    #[test]
    fn corrupt_backup_stays_pending_and_is_never_overwritten() {
        let temp = TempDir::new("corrupt");
        let path = temp.backup_path();
        fs::write(&path, "{not json").unwrap();
        let slot = Mutex::new(None);
        assert!(hydrate_memory(&slot, &path).is_err());
        let error = enable_capture_proxy_with_path(&slot, &path, "Wi-Fi", 8080, |_| {
            panic!("backend must refuse before invoking networksetup")
        })
        .unwrap_err();
        assert!(error.contains("待恢复状态"));
        assert_eq!(fs::read_to_string(&path).unwrap(), "{not json");
    }
}
