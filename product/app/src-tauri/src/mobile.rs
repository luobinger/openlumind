//! 移动端真机/模拟器自动化后端。
//! 前端已经实现了 mobile 工具的流程编排（批量、坐标校验、界面元素映射、iOS 模拟器流程），
//! 这里提供 adb / emulator / xcrun simctl 的异步并发桥接与安全边界校验。
//!
//! 边界：不操作真 iPhone（只经 simctl 驱动 iOS 模拟器）；iOS 模拟器点击/输入依赖
//! CoreSimulator 的 HID 自动化服务，这里没有该服务时明确报错，不假装成功。

use std::collections::HashMap;
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;

use base64::Engine;
use image::GenericImageView;
use serde_json::{json, Value};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};

const MAX_TEXT_OUTPUT_BYTES: usize = 4 * 1024 * 1024;
const MAX_SCREENSHOT_BYTES: usize = 25 * 1024 * 1024;
const MAX_CRASH_LOG_BYTES: u64 = 32 * 1024;

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
}

fn mobile_temp_dir() -> Result<PathBuf, String> {
    let dir = std::env::temp_dir().join("openlumind-mobile");
    std::fs::create_dir_all(&dir).map_err(|e| format!("创建移动端临时目录失败: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

struct TempFileGuard(PathBuf);

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self(path)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

fn create_unique_temp_file(prefix: &str, ext: &str) -> Result<(PathBuf, std::fs::File), String> {
    let dir = mobile_temp_dir()?;
    let path = dir.join(format!("{prefix}-{}.{ext}", uuid::Uuid::new_v4()));
    let mut opts = std::fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let file = opts
        .open(&path)
        .map_err(|e| format!("创建安全临时文件失败: {e}"))?;
    Ok((path, file))
}

fn is_valid_serial(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && !s.starts_with('-')
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
}

fn is_valid_avd_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && !s.starts_with('-')
        && !s.contains("..")
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

fn is_valid_udid(s: &str) -> bool {
    s.eq_ignore_ascii_case("booted") || uuid::Uuid::parse_str(s).is_ok()
}

fn is_valid_executable_name(s: &str) -> bool {
    let t = s.trim();
    !t.is_empty()
        && t.len() <= 255
        && !t.starts_with('.')
        && !t.contains('/')
        && !t.contains('\\')
        && !t.contains("..")
        && !t.contains('\0')
}

fn sdk_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for key in ["ANDROID_SDK_ROOT", "ANDROID_HOME"] {
        if let Some(v) = std::env::var_os(key) {
            if !v.is_empty() {
                roots.push(PathBuf::from(v));
            }
        }
    }
    if let Some(home) = home_dir() {
        roots.push(home.join("Library/Android/sdk"));
        roots.push(home.join("Android/Sdk"));
    }
    roots
}

fn executable(path: &Path) -> Option<String> {
    if path.is_file() {
        Some(path.to_string_lossy().to_string())
    } else {
        None
    }
}

fn find_in_sdk(rel: &str, searched: &mut Vec<String>) -> Option<String> {
    for root in sdk_roots() {
        let p = root.join(rel);
        searched.push(p.to_string_lossy().to_string());
        if let Some(found) = executable(&p) {
            return Some(found);
        }
    }
    None
}

fn find_on_path(name: &str, searched: &mut Vec<String>) -> Option<String> {
    searched.push(format!("PATH:{name}"));
    let resolved = crate::process_util::resolve_command(name, None);
    if resolved.contains('/') && Path::new(&resolved).exists() {
        return Some(resolved);
    }
    None
}

fn find_adb(searched: &mut Vec<String>) -> Option<String> {
    find_in_sdk("platform-tools/adb", searched)
        .or_else(|| find_in_sdk("platform-tools/adb.exe", searched))
        .or_else(|| find_on_path("adb", searched))
}

fn find_emulator(searched: &mut Vec<String>) -> Option<String> {
    find_in_sdk("emulator/emulator", searched)
        .or_else(|| find_in_sdk("emulator/emulator.exe", searched))
        .or_else(|| find_on_path("emulator", searched))
}

async fn read_pipe_capped<R: AsyncRead + Unpin>(
    mut reader: R,
    limit: usize,
    abort_on_overflow: bool,
) -> Result<(Vec<u8>, bool), String> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    let mut truncated = false;
    loop {
        let n = reader
            .read(&mut chunk)
            .await
            .map_err(|e| format!("读取子进程输出失败: {e}"))?;
        if n == 0 {
            break;
        }
        if !truncated {
            if buf.len().saturating_add(n) <= limit {
                buf.extend_from_slice(&chunk[..n]);
            } else {
                let take = limit.saturating_sub(buf.len());
                buf.extend_from_slice(&chunk[..take]);
                truncated = true;
                if abort_on_overflow {
                    return Err(format!("子进程输出超过 {limit} 字节上限"));
                }
            }
        }
    }
    Ok((buf, truncated))
}

struct AsyncExecOutput {
    code: Option<i32>,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
    timed_out: bool,
    error: Option<String>,
}

async fn run_process_async(
    program: &str,
    args: &[String],
    timeout_ms: Option<u64>,
    stdin: Option<&str>,
    env: Option<(&str, String)>,
    max_stdout: usize,
    abort_on_stdout_overflow: bool,
) -> AsyncExecOutput {
    let mut cmd = tokio::process::Command::new(program);
    if let Some((key, value)) = env {
        cmd.env(key, value);
    }
    cmd.args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    if stdin.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            return AsyncExecOutput {
                code: None,
                stdout: Vec::new(),
                stderr: Vec::new(),
                timed_out: false,
                error: Some(e.to_string()),
            };
        }
    };

    let stdin_pipe = child.stdin.take();
    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();
    let stdin_bytes = stdin.map(|s| s.as_bytes().to_vec());

    let limit = Duration::from_millis(timeout_ms.unwrap_or(30_000).clamp(500, 600_000));
    let io_and_wait = async {
        let stdin_fut = async move {
            if let (Some(mut pipe), Some(data)) = (stdin_pipe, stdin_bytes) {
                let _ = pipe.write_all(&data).await;
                let _ = pipe.shutdown().await;
            }
        };
        let stdout_fut = async move {
            match stdout_pipe {
                Some(p) => read_pipe_capped(p, max_stdout, abort_on_stdout_overflow).await,
                None => Ok((Vec::new(), false)),
            }
        };
        let stderr_fut = async move {
            match stderr_pipe {
                Some(p) => read_pipe_capped(p, MAX_TEXT_OUTPUT_BYTES, false).await,
                None => Ok((Vec::new(), false)),
            }
        };
        let wait_fut = child.wait();
        let ((), stdout_res, stderr_res, status_res) =
            tokio::join!(stdin_fut, stdout_fut, stderr_fut, wait_fut);
        (stdout_res, stderr_res, status_res)
    };

    match tokio::time::timeout(limit, io_and_wait).await {
        Ok((stdout_res, stderr_res, status_res)) => {
            let stdout = match stdout_res {
                Ok((bytes, _)) => bytes,
                Err(e) => {
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                    return AsyncExecOutput {
                        code: None,
                        stdout: Vec::new(),
                        stderr: Vec::new(),
                        timed_out: false,
                        error: Some(e),
                    };
                }
            };
            let stderr = stderr_res.map(|(b, _)| b).unwrap_or_default();
            match status_res {
                Ok(status) => AsyncExecOutput {
                    code: status.code(),
                    stdout,
                    stderr,
                    timed_out: false,
                    error: None,
                },
                Err(e) => AsyncExecOutput {
                    code: None,
                    stdout,
                    stderr,
                    timed_out: false,
                    error: Some(e.to_string()),
                },
            }
        }
        Err(_) => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            AsyncExecOutput {
                code: None,
                stdout: Vec::new(),
                stderr: Vec::new(),
                timed_out: true,
                error: None,
            }
        }
    }
}

async fn run_with_timeout_env(
    program: &str,
    args: &[String],
    timeout_ms: Option<u64>,
    stdin: Option<&str>,
    env: Option<(&str, String)>,
) -> (Option<i32>, String, String, bool, Option<String>) {
    let out = run_process_async(
        program,
        args,
        timeout_ms,
        stdin,
        env,
        MAX_TEXT_OUTPUT_BYTES,
        false,
    )
    .await;
    (
        out.code,
        String::from_utf8_lossy(&out.stdout).to_string(),
        String::from_utf8_lossy(&out.stderr).to_string(),
        out.timed_out,
        out.error,
    )
}

async fn run_with_timeout(
    program: &str,
    args: &[String],
    timeout_ms: Option<u64>,
    stdin: Option<&str>,
) -> (Option<i32>, String, String, bool, Option<String>) {
    run_with_timeout_env(program, args, timeout_ms, stdin, None).await
}

async fn avd_names(searched: &mut Vec<String>) -> Vec<String> {
    let mut names = Vec::new();
    if let Some(emulator) = find_emulator(searched) {
        let (code, stdout, _, _, err) =
            run_with_timeout(&emulator, &["-list-avds".to_string()], Some(8_000), None).await;
        if err.is_none() && code == Some(0) {
            for line in stdout.lines() {
                let name = line.trim();
                if !name.is_empty() && !names.iter().any(|n| n == name) {
                    names.push(name.to_string());
                }
            }
        }
    }
    if let Some(home) = home_dir() {
        let avd_dir = home.join(".android/avd");
        if let Ok(entries) = std::fs::read_dir(&avd_dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if let Some(stem) = name.strip_suffix(".ini") {
                    if !names.iter().any(|n| n == stem) {
                        names.push(stem.to_string());
                    }
                }
            }
        }
    }
    names.sort();
    names
}

fn has_mobile_dump_subpath(resolved: &Path) -> bool {
    let comps: Vec<&str> = resolved
        .components()
        .filter_map(|c| match c {
            Component::Normal(s) => s.to_str(),
            _ => None,
        })
        .collect();
    comps
        .windows(2)
        .enumerate()
        .any(|(idx, w)| w == [".openlumind", "mobile-dump"] && idx + 2 < comps.len())
}

fn validate_adb_pull_target(local: &str) -> Result<PathBuf, String> {
    const REJECT_MSG: &str =
        "安全边界拦截了 pull：目标路径必须位于工作区 .openlumind/mobile-dump/ 内";
    let trimmed = local.trim();
    if trimmed.is_empty() {
        return Err(REJECT_MSG.into());
    }
    let raw = Path::new(trimmed);
    if raw
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err(REJECT_MSG.into());
    }
    let resolved = crate::files::require_inside_workspace(trimmed, true)
        .map_err(|_| REJECT_MSG.to_string())?;
    if !has_mobile_dump_subpath(&resolved) {
        return Err(REJECT_MSG.into());
    }
    let parent = resolved
        .parent()
        .ok_or_else(|| REJECT_MSG.to_string())?;
    std::fs::create_dir_all(parent).map_err(|e| format!("创建 mobile-dump 目录失败: {e}"))?;
    Ok(resolved)
}

fn validate_adb_args(args: &[String]) -> Result<(), String> {
    if args.is_empty() {
        return Err("adb 参数不能为空".into());
    }
    let sub = args[0].as_str();
    if sub.starts_with('-') {
        return Err(format!("安全边界拦截了全局参数或非法子命令: {sub}"));
    }
    const ALLOWED_SUBCOMMANDS: &[&str] = &[
        "devices",
        "mdns",
        "pair",
        "connect",
        "disconnect",
        "install",
        "uninstall",
        "shell",
        "pull",
        "push",
        "forward",
        "reverse",
        "logcat",
        "emu",
        "get-state",
        "wait-for-device",
        "bugreport",
        "version",
    ];
    if !ALLOWED_SUBCOMMANDS.contains(&sub) {
        return Err(format!("安全边界拦截了未授权的 adb 子命令: {sub}"));
    }

    match sub {
        "pull" => {
            let mut positional = Vec::new();
            let mut i = 1;
            while i < args.len() {
                let a = args[i].as_str();
                if a == "-z" {
                    i += 2;
                    continue;
                }
                if a.starts_with('-') {
                    if !matches!(a, "-a" | "-Z") {
                        return Err(format!("adb pull 不支持参数: {a}"));
                    }
                    i += 1;
                    continue;
                }
                positional.push(a);
                i += 1;
            }
            if positional.len() != 2 {
                return Err(
                    "安全边界拦截了 pull：目标路径必须位于工作区 .openlumind/mobile-dump/ 内".into(),
                );
            }
            validate_adb_pull_target(positional[1])?;
        }
        "push" => {
            let mut positional = Vec::new();
            let mut i = 1;
            while i < args.len() {
                let a = args[i].as_str();
                if a == "-z" {
                    i += 2;
                    continue;
                }
                if a.starts_with('-') {
                    if !matches!(a, "-n" | "-Z" | "--sync") {
                        return Err(format!("adb push 不支持参数: {a}"));
                    }
                    i += 1;
                    continue;
                }
                positional.push(a);
                i += 1;
            }
            if positional.len() != 2 {
                return Err("adb push 需要明确的本地源路径与设备目标路径".into());
            }
            crate::files::require_inside_workspace(positional[0], false)
                .map_err(|e| format!("安全边界拦截了 push 源路径: {e}"))?;
        }
        "install" => {
            let mut positional = Vec::new();
            let mut i = 1;
            while i < args.len() {
                let a = args[i].as_str();
                if a == "--abi" {
                    i += 2;
                    continue;
                }
                if a.starts_with('-') {
                    i += 1;
                    continue;
                }
                positional.push(a);
                i += 1;
            }
            let Some(apk_path) = positional.last().copied() else {
                return Err("adb install 缺少 APK 路径".into());
            };
            crate::files::require_inside_workspace(apk_path, false)
                .map_err(|e| format!("安全边界拦截了 install 路径: {e}"))?;
        }
        "bugreport" => {
            for a in &args[1..] {
                if !a.starts_with('-') {
                    crate::files::require_inside_workspace(a, true)
                        .map_err(|e| format!("安全边界拦截了 bugreport 输出路径: {e}"))?;
                }
            }
        }
        "forward" | "reverse" => {
            for a in &args[1..] {
                if a.starts_with("localfilesystem:") {
                    return Err("安全边界拦截了 localfilesystem 端口映射".into());
                }
            }
        }
        _ => {}
    }
    Ok(())
}

fn validate_simctl_args(args: &[String]) -> Result<(), String> {
    if args.is_empty() {
        return Err("simctl 参数不能为空".into());
    }
    let sub = args[0].as_str();
    if sub.starts_with('-') {
        return Err(format!("安全边界拦截了非法 simctl 参数: {sub}"));
    }
    if matches!(sub, "spawn" | "erase" | "keychain" | "io") {
        return Err(format!("安全边界拦截了高危 simctl 子命令: {sub}"));
    }
    const ALLOWED_SIMCTL: &[&str] = &[
        "list",
        "listapps",
        "appinfo",
        "boot",
        "shutdown",
        "bootstatus",
        "install",
        "uninstall",
        "launch",
        "terminate",
        "openurl",
        "ui",
        "pbcopy",
        "pbpaste",
        "addmedia",
        "get_app_container",
        "privacy",
        "status_bar",
    ];
    if !ALLOWED_SIMCTL.contains(&sub) {
        return Err(format!("安全边界拦截了未授权的 simctl 子命令: {sub}"));
    }

    let positional: Vec<&str> = args[1..]
        .iter()
        .map(|s| s.as_str())
        .filter(|s| !s.starts_with('-'))
        .collect();

    if sub != "list" {
        let Some(udid) = positional.first().copied() else {
            return Err(format!("simctl {sub} 缺少模拟器 UDID"));
        };
        if !is_valid_udid(udid) {
            return Err(format!("simctl {sub} 包含非法 UDID: {udid}"));
        }
    }

    match sub {
        "install" => {
            let Some(app_path) = positional.get(1).copied() else {
                return Err("simctl install 缺少应用包路径".into());
            };
            crate::files::require_inside_workspace(app_path, false)
                .map_err(|e| format!("安全边界拦截了 simctl install 路径: {e}"))?;
        }
        "addmedia" => {
            if positional.len() < 2 {
                return Err("simctl addmedia 缺少媒体文件路径".into());
            }
            for media in &positional[1..] {
                crate::files::require_inside_workspace(media, false)
                    .map_err(|e| format!("安全边界拦截了 simctl addmedia 路径: {e}"))?;
            }
        }
        _ => {}
    }

    Ok(())
}

async fn adb_result(serial: Option<&str>, args: &[String], timeout_ms: Option<u64>) -> Value {
    if let Some(s) = serial {
        if !is_valid_serial(s) {
            return json!({
                "ok": false,
                "rejected": format!("非法设备 serial: {s}"),
                "stdout": "",
                "stderr": "",
            });
        }
    }
    if let Err(reason) = validate_adb_args(args) {
        return json!({
            "ok": false,
            "rejected": reason,
            "stdout": "",
            "stderr": "",
        });
    }
    let mut searched = Vec::new();
    let Some(adb) = find_adb(&mut searched) else {
        return json!({
            "ok": false,
            "missing_adb": true,
            "searched": searched,
            "stdout": "",
            "stderr": "",
        });
    };
    let mut full = Vec::new();
    if let Some(s) = serial {
        full.push("-s".to_string());
        full.push(s.to_string());
    }
    full.extend(args.iter().cloned());
    let (code, stdout, stderr, timed_out, spawn_error) =
        run_with_timeout(&adb, &full, timeout_ms, None).await;
    json!({
        "ok": spawn_error.is_none() && !timed_out && code == Some(0),
        "code": code,
        "stdout": stdout,
        "stderr": spawn_error.unwrap_or(stderr),
        "timed_out": timed_out,
    })
}

/// 执行一条白名单校验后的 adb 命令，返回 stdout/stderr/退出码。
#[tauri::command]
pub async fn mobile_adb(
    serial: Option<String>,
    args: Vec<String>,
    timeout_ms: Option<u64>,
) -> Result<Value, String> {
    Ok(adb_result(serial.as_deref(), &args, timeout_ms).await)
}

/// 检查 Android SDK、adb、emulator 与已有 AVD。
#[tauri::command]
pub async fn mobile_sdk() -> Result<Value, String> {
    let mut searched = Vec::new();
    let adb = find_adb(&mut searched);
    let emulator = find_emulator(&mut searched);
    let avds = avd_names(&mut searched).await;
    Ok(json!({
        "adb": adb,
        "emulator": emulator,
        "avds": avds,
        "searched": searched,
    }))
}

struct EmulatorEntry {
    child: Child,
    log_path: PathBuf,
}

static EMULATORS: LazyLock<Mutex<HashMap<String, EmulatorEntry>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// 退出前清理所有由本应用启动的后台模拟器进程与临时日志。
pub fn stop() {
    if let Ok(mut slot) = EMULATORS.lock() {
        for (_, mut entry) in slot.drain() {
            let _ = entry.child.kill();
            let _ = entry.child.wait();
            let _ = std::fs::remove_file(&entry.log_path);
        }
    }
}

fn create_emulator_log_file(avd: &str) -> Result<(PathBuf, std::fs::File), String> {
    let safe: String = avd
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    create_unique_temp_file(&format!("emulator-{safe}"), "log")
}

/// 无窗口启动一个 Android 模拟器（前台不占屏幕），随后前端轮询 adb devices 等开机完成。
#[tauri::command]
pub async fn mobile_emulator_start(avd: String) -> Result<Value, String> {
    let avd = avd.trim().to_string();
    if !is_valid_avd_name(&avd) {
        return Ok(json!({"ok": false, "error": "avd 名称非法（不能为空、不能以 - 开头或含路径符号）"}));
    }
    let mut searched = Vec::new();
    let Some(emulator) = find_emulator(&mut searched) else {
        return Ok(json!({"ok": false, "missing_sdk": true, "searched": searched}));
    };
    let mut slot = EMULATORS.lock().map_err(|_| "模拟器状态锁失败".to_string())?;
    if let Some(entry) = slot.get_mut(&avd) {
        if entry.child.try_wait().ok().flatten().is_none() {
            return Ok(json!({"ok": true, "started_here": true, "running": true, "already_running": true}));
        }
        let _ = std::fs::remove_file(&entry.log_path);
        slot.remove(&avd);
    }
    let (log_path, log) = create_emulator_log_file(&avd)?;
    let log_err = log.try_clone().map_err(|e| format!("复制日志句柄失败：{e}"))?;
    let child = Command::new(&emulator)
        .args([
            "-avd",
            &avd,
            "-no-window",
            "-no-audio",
            "-no-boot-anim",
            "-no-snapshot-save",
            "-gpu",
            "swiftshader_indirect",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err))
        .spawn();
    match child {
        Ok(child) => {
            slot.insert(avd, EmulatorEntry { child, log_path });
            Ok(json!({"ok": true, "started_here": true, "running": true}))
        }
        Err(e) => {
            let _ = std::fs::remove_file(&log_path);
            Ok(json!({"ok": false, "spawn_error": e.to_string()}))
        }
    }
}

/// 查询由本程序启动的模拟器状态与日志尾部。
#[tauri::command]
pub async fn mobile_emulator_status(avd: String) -> Result<Value, String> {
    let avd_trimmed = avd.trim();
    if !is_valid_avd_name(avd_trimmed) {
        return Ok(json!({"running": false, "started_here": false, "error": "avd 名称非法"}));
    }
    let mut slot = EMULATORS.lock().map_err(|_| "模拟器状态锁失败".to_string())?;
    let Some(entry) = slot.get_mut(avd_trimmed) else {
        return Ok(json!({"running": false, "started_here": false}));
    };
    let exit = entry.child.try_wait().map_err(|e| e.to_string())?;
    let log_text = std::fs::read_to_string(&entry.log_path).unwrap_or_default();
    let tail: String = {
        let lines: Vec<&str> = log_text.lines().collect();
        let start = lines.len().saturating_sub(12);
        lines[start..].join("\n")
    };
    Ok(match exit {
        None => json!({"running": true, "started_here": true, "log_tail": tail}),
        Some(status) => {
            let code = status.code();
            let _ = std::fs::remove_file(&entry.log_path);
            slot.remove(avd_trimmed);
            json!({"running": false, "started_here": true, "exit_code": code, "log_tail": tail})
        }
    })
}

pub(crate) fn png_dims(bytes: &[u8]) -> Option<(u32, u32)> {
    const PNG_SIG: [u8; 8] = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a];
    if bytes.len() < 24 || bytes[0..8] != PNG_SIG || bytes[8..12] != [0, 0, 0, 13] || &bytes[12..16] != b"IHDR" {
        return None;
    }
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if w == 0 || h == 0 {
        return None;
    }
    Some((w, h))
}

struct ProcessedScreenshot {
    png_bytes: Vec<u8>,
    orig_w: u32,
    orig_h: u32,
    image_w: u32,
    image_h: u32,
    all_black: bool,
}

fn process_screenshot_png(bytes: Vec<u8>, max_side: Option<u32>) -> Result<ProcessedScreenshot, String> {
    let (orig_w, orig_h) = png_dims(&bytes).ok_or_else(|| "非合法 PNG 数据".to_string())?;
    let img = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png)
        .map_err(|e| format!("PNG 解码失败: {e}"))?;
    let all_black = img
        .to_rgba8()
        .pixels()
        .all(|p| p[0] == 0 && p[1] == 0 && p[2] == 0);
    if let Some(limit) = max_side.filter(|&m| m > 0) {
        if orig_w > limit || orig_h > limit {
            let resized = img.resize(limit, limit, image::imageops::FilterType::Triangle);
            let (image_w, image_h) = resized.dimensions();
            let mut encoded = Vec::new();
            resized
                .write_to(&mut Cursor::new(&mut encoded), image::ImageFormat::Png)
                .map_err(|e| format!("PNG 重编码失败: {e}"))?;
            return Ok(ProcessedScreenshot {
                png_bytes: encoded,
                orig_w,
                orig_h,
                image_w,
                image_h,
                all_black,
            });
        }
    }
    Ok(ProcessedScreenshot {
        png_bytes: bytes,
        orig_w,
        orig_h,
        image_w: orig_w,
        image_h: orig_h,
        all_black,
    })
}

/// Android 截图：adb exec-out screencap -p，返回 data URL 与像素尺寸。
#[tauri::command]
pub async fn mobile_screencap(serial: String, max_side: Option<u32>) -> Result<Value, String> {
    if !is_valid_serial(&serial) {
        return Ok(json!({"ok": false, "rejected": format!("非法设备 serial: {serial}")}));
    }
    let mut searched = Vec::new();
    let Some(adb) = find_adb(&mut searched) else {
        return Ok(json!({"ok": false, "missing_adb": true, "searched": searched}));
    };
    let args = vec![
        "-s".to_string(),
        serial,
        "exec-out".to_string(),
        "screencap".to_string(),
        "-p".to_string(),
    ];
    let out = run_process_async(
        &adb,
        &args,
        Some(30_000),
        None,
        None,
        MAX_SCREENSHOT_BYTES,
        true,
    )
    .await;
    if out.timed_out {
        return Ok(json!({"ok": false, "timed_out": true}));
    }
    if let Some(err) = out.error {
        return Ok(json!({"ok": false, "spawn_error": err}));
    }
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if out.code != Some(0) {
        return Ok(json!({
            "ok": false,
            "code": out.code,
            "stderr": stderr.trim(),
        }));
    }
    let bytes = out.stdout;
    if png_dims(&bytes).is_none() {
        return Ok(json!({
            "ok": false,
            "not_png": true,
            "stderr": stderr.trim(),
            "bytes": bytes.len(),
        }));
    }
    let processed = match process_screenshot_png(bytes, max_side) {
        Ok(p) => p,
        Err(e) => {
            return Ok(json!({
                "ok": false,
                "not_png": true,
                "stderr": e,
            }));
        }
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&processed.png_bytes);
    Ok(json!({
        "ok": true,
        "data_url": format!("data:image/png;base64,{b64}"),
        "width": processed.orig_w,
        "height": processed.orig_h,
        "image_width": processed.image_w,
        "image_height": processed.image_h,
        "all_black": processed.all_black,
    }))
}

fn is_valid_xcode_developer_dir(dir: &Path) -> bool {
    if !dir.is_dir() {
        return false;
    }
    if dir
        .components()
        .any(|c| c.as_os_str() == "CommandLineTools")
        || dir.to_string_lossy().contains("CommandLineTools")
    {
        return false;
    }
    dir.join("usr/bin/simctl").is_file()
}

async fn preferred_xcode_developer_dir() -> Option<String> {
    // 优先级：1) 用户显式且有效的 DEVELOPER_DIR → 2) xcode-select -p（非 CommandLineTools 且含 simctl）
    // → 3) /Applications/Xcode.app/Contents/Developer。
    if let Some(raw) = std::env::var_os("DEVELOPER_DIR") {
        let trimmed = raw.to_string_lossy().trim().to_string();
        if !trimmed.is_empty() && is_valid_xcode_developer_dir(Path::new(&trimmed)) {
            return Some(trimmed);
        }
    }
    let (code, stdout, _, _, err) = run_with_timeout(
        &crate::process_util::resolve_command("xcode-select", None),
        &["-p".to_string()],
        Some(5000),
        None,
    )
    .await;
    if err.is_none() && code == Some(0) {
        let dir = stdout.trim().to_string();
        if !dir.is_empty() && is_valid_xcode_developer_dir(Path::new(&dir)) {
            return Some(dir);
        }
    }
    let full = Path::new("/Applications/Xcode.app/Contents/Developer");
    if is_valid_xcode_developer_dir(full) {
        return Some(full.to_string_lossy().to_string());
    }
    None
}

fn find_xcrun() -> Option<String> {
    let resolved = crate::process_util::resolve_command("xcrun", None);
    (resolved.contains('/') && Path::new(&resolved).exists()).then_some(resolved)
}

async fn run_xcrun(
    xcrun: &str,
    args: &[String],
    timeout_ms: Option<u64>,
    stdin: Option<&str>,
) -> (Option<i32>, String, String, bool, Option<String>) {
    let env = preferred_xcode_developer_dir()
        .await
        .map(|dir| ("DEVELOPER_DIR", dir));
    run_with_timeout_env(xcrun, args, timeout_ms, stdin, env).await
}

/// 查询 Xcode 与 iOS 模拟器运行时是否就绪。
#[tauri::command]
pub async fn mobile_xcode() -> Result<Value, String> {
    let macos = cfg!(target_os = "macos");
    if !macos {
        return Ok(json!({"macos": false}));
    }
    let developer_dir = preferred_xcode_developer_dir().await;
    let coresim = match find_xcrun() {
        Some(xcrun) => {
            run_xcrun(
                &xcrun,
                &["simctl".to_string(), "list".to_string(), "devices".to_string()],
                Some(8000),
                None,
            )
            .await
            .0 == Some(0)
        }
        None => false,
    };
    Ok(json!({
        "macos": true,
        "developer_dir": developer_dir,
        "coresim": coresim,
    }))
}

/// 执行白名单校验后的 xcrun simctl 子命令。
#[tauri::command]
pub async fn mobile_simctl(
    args: Vec<String>,
    timeout_ms: Option<u64>,
    stdin: Option<String>,
) -> Result<Value, String> {
    if let Err(reason) = validate_simctl_args(&args) {
        return Ok(json!({
            "ok": false,
            "rejected": reason,
            "stdout": "",
            "stderr": "",
        }));
    }
    let Some(xcrun) = find_xcrun() else {
        return Ok(json!({"ok": false, "missing_xcode": true, "stdout": "", "stderr": ""}));
    };
    let mut full = vec!["simctl".to_string()];
    full.extend(args);
    let (code, stdout, stderr, timed_out, spawn_error) =
        run_xcrun(&xcrun, &full, timeout_ms, stdin.as_deref()).await;
    Ok(json!({
        "ok": spawn_error.is_none() && !timed_out && code == Some(0),
        "code": code,
        "stdout": stdout,
        "stderr": spawn_error.unwrap_or(stderr),
        "timed_out": timed_out,
    }))
}

pub(crate) fn scale_for_device_type(device_type_id: &str) -> f64 {
    let short = device_type_id.rsplit('.').next().unwrap_or(device_type_id);
    if short.contains("iPad") || short.contains("Duo") || short.contains("iPod") {
        return 2.0;
    }
    if short.starts_with("iPhone-SE")
        || matches!(
            short,
            "iPhone-XR"
                | "iPhone-11"
                | "iPhone-8"
                | "iPhone-7"
                | "iPhone-6s"
                | "iPhone-6"
                | "iPhone-5s"
                | "iPhone-5"
                | "iPhone-4s"
        )
    {
        return 2.0;
    }
    if short.starts_with("iPhone") {
        return 3.0;
    }
    2.0
}

fn find_device_type_in_simctl_json(v: &Value, udid: &str) -> Option<String> {
    let want_booted = udid.eq_ignore_ascii_case("booted");
    let runtimes = v.get("devices").and_then(Value::as_object)?;
    for devices in runtimes.values().filter_map(Value::as_array) {
        for d in devices {
            let matched = if want_booted {
                d.get("state").and_then(Value::as_str) == Some("Booted")
            } else {
                d.get("udid").and_then(Value::as_str) == Some(udid)
            };
            if matched {
                return d
                    .get("deviceTypeIdentifier")
                    .and_then(Value::as_str)
                    .map(str::to_string);
            }
        }
    }
    None
}

/// 从 simctl 设备类型推导屏幕倍率：iPad/折叠屏/@2x iPhone 为 2x，其余 iPhone 为 3x。
/// 截图接口的 width/height 是像素，前端点坐标换算依赖倍数；找不到设备时明确报错，不再静默回退 1.0。
pub async fn sim_device_scale(udid: &str) -> Result<f64, String> {
    if !is_valid_udid(udid) {
        return Err(format!("非法的模拟器 UDID: {udid}"));
    }
    let xcrun = find_xcrun().ok_or_else(|| "未找到 Xcode 或 xcrun".to_string())?;
    let args = vec![
        "simctl".to_string(),
        "list".to_string(),
        "devices".to_string(),
        "-j".to_string(),
    ];
    let (code, stdout, stderr, timed_out, err) =
        run_xcrun(&xcrun, &args, Some(8000), None).await;
    if let Some(e) = err {
        return Err(format!("查询模拟器列表失败: {e}"));
    }
    if timed_out || code != Some(0) {
        return Err(format!("simctl list devices 失败: {}", stderr.trim()));
    }
    let v: Value =
        serde_json::from_str(&stdout).map_err(|e| format!("解析 simctl 设备列表失败: {e}"))?;
    let dtype = find_device_type_in_simctl_json(&v, udid)
        .ok_or_else(|| format!("未找到匹配的 iOS 模拟器设备: {udid}"))?;
    Ok(scale_for_device_type(&dtype))
}

async fn capture_sim_screenshot(
    udid: &str,
    max_side: Option<u32>,
    include_image: bool,
) -> Result<Value, String> {
    if !is_valid_udid(udid) {
        return Ok(json!({"ok": false, "rejected": format!("非法的模拟器 UDID: {udid}")}));
    }
    let Some(xcrun) = find_xcrun() else {
        return Ok(json!({"ok": false, "missing_xcode": true}));
    };
    let (path, file) = create_unique_temp_file("sim-shot", "png")?;
    drop(file);
    let guard = TempFileGuard::new(path);
    let path_s = guard.path().to_string_lossy().to_string();
    let args = vec![
        "simctl".to_string(),
        "io".to_string(),
        udid.to_string(),
        "screenshot".to_string(),
        path_s,
    ];
    let (code, _stdout, stderr, timed_out, spawn_error) =
        run_xcrun(&xcrun, &args, Some(20_000), None).await;
    if spawn_error.is_some() || timed_out || code != Some(0) {
        return Ok(json!({
            "ok": false,
            "code": code,
            "stderr": spawn_error.clone().unwrap_or(stderr).trim(),
            "timed_out": timed_out,
            "spawn_error": spawn_error,
        }));
    }
    let bytes = match std::fs::read(guard.path()) {
        Ok(b) => b,
        Err(e) => return Ok(json!({"ok": false, "stderr": e.to_string()})),
    };
    if bytes.len() > MAX_SCREENSHOT_BYTES {
        return Ok(json!({"ok": false, "stderr": "模拟器截图超过 25 MiB 上限"}));
    }
    let Some((orig_w, orig_h)) = png_dims(&bytes) else {
        return Ok(json!({"ok": false, "not_png": true}));
    };
    let scale = match sim_device_scale(udid).await {
        Ok(s) => s,
        Err(e) => {
            return Ok(json!({
                "ok": false,
                "code": "SCALE_UNAVAILABLE",
                "stderr": e,
            }));
        }
    };
    if !include_image {
        return Ok(json!({
            "ok": true,
            "width": orig_w,
            "height": orig_h,
            "scale": scale,
            "width_pt": (orig_w as f64 / scale).round(),
            "height_pt": (orig_h as f64 / scale).round(),
        }));
    }
    let processed = match process_screenshot_png(bytes, max_side) {
        Ok(p) => p,
        Err(e) => {
            return Ok(json!({
                "ok": false,
                "not_png": true,
                "stderr": e,
            }));
        }
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&processed.png_bytes);
    Ok(json!({
        "ok": true,
        "data_url": format!("data:image/png;base64,{b64}"),
        "width": processed.orig_w,
        "height": processed.orig_h,
        "image_width": processed.image_w,
        "image_height": processed.image_h,
        "scale": scale,
        "width_pt": (processed.orig_w as f64 / scale).round(),
        "height_pt": (processed.orig_h as f64 / scale).round(),
        "all_black": processed.all_black,
    }))
}

/// 轻量获取 iOS 模拟器屏幕像素与逻辑点尺寸（跳过缩放重编码与 base64 编码）。
pub async fn sim_device_dims(udid: &str) -> Result<Value, String> {
    capture_sim_screenshot(udid, None, false).await
}

/// iOS 模拟器截图：xcrun simctl io <udid> screenshot。
#[tauri::command]
pub async fn mobile_sim_screenshot(udid: String, max_side: Option<u32>) -> Result<Value, String> {
    capture_sim_screenshot(&udid, max_side, true).await
}

/// 查 iOS 模拟器里某个 App 最近的崩溃日志（DiagnosticReports）。
#[tauri::command]
pub async fn mobile_sim_crashes(
    udid: String,
    executable: String,
    since_secs: Option<u64>,
    limit: Option<usize>,
) -> Result<Value, String> {
    if !is_valid_udid(&udid) {
        return Err(format!("非法的模拟器 UDID: {udid}"));
    }
    let exec_trimmed = executable.trim();
    if !is_valid_executable_name(exec_trimmed) {
        return Err("executable 参数非法（不能为空且不能包含路径分隔符或 ..）".into());
    }
    let Some(home) = home_dir() else {
        return Ok(json!([]));
    };
    let dir = home.join("Library/Logs/DiagnosticReports");
    let cutoff = since_secs.map(|s| {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs().saturating_sub(s))
            .unwrap_or(0)
    });
    let mut files: Vec<(u64, PathBuf)> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name.starts_with(exec_trimmed) {
                continue;
            }
            if !(name.ends_with(".ips") || name.ends_with(".crash")) {
                continue;
            }
            let mtime = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            if cutoff.is_some_and(|c| mtime < c) {
                continue;
            }
            files.push((mtime, entry.path()));
        }
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    let limit = limit.unwrap_or(3).clamp(1, 20);
    let mut out = Vec::new();
    for (mtime, path) in files.into_iter().take(limit) {
        let Ok(file) = std::fs::File::open(&path) else {
            continue;
        };
        let mut buf = Vec::new();
        if file.take(MAX_CRASH_LOG_BYTES).read_to_end(&mut buf).is_err() {
            continue;
        }
        let content = String::from_utf8_lossy(&buf);
        out.push(json!({
            "path": path.to_string_lossy(),
            "mtime": mtime,
            "content": content.chars().take(8000).collect::<String>(),
        }));
    }
    Ok(Value::Array(out))
}

/// 向设备相册推一张截图（Android adb push / iOS 模拟器 simctl addmedia）。
#[tauri::command]
pub async fn mobile_push_image(
    platform: String,
    serial: String,
    image_base64: String,
) -> Result<Value, String> {
    let is_ios = platform.eq_ignore_ascii_case("ios");
    let is_android = platform.eq_ignore_ascii_case("android");
    if !is_ios && !is_android {
        return Ok(json!({"ok": false, "code": "ALBUM_BAD_PLATFORM", "detail": format!("不支持的平台: {platform}")}));
    }
    if is_ios && !is_valid_udid(&serial) {
        return Ok(json!({"ok": false, "code": "ALBUM_BAD_SERIAL", "detail": "非法的 iOS 模拟器 UDID"}));
    }
    if is_android && !is_valid_serial(&serial) {
        return Ok(json!({"ok": false, "code": "ALBUM_BAD_SERIAL", "detail": "非法的 Android 设备 serial"}));
    }

    let trimmed = image_base64.trim();
    let raw = trimmed
        .strip_prefix("data:image/png;base64,")
        .or_else(|| trimmed.strip_prefix("data:image/jpeg;base64,"))
        .or_else(|| trimmed.strip_prefix("data:image/jpg;base64,"))
        .unwrap_or(trimmed);
    let bytes = match crate::net::b64_decode_limited(raw, MAX_SCREENSHOT_BYTES) {
        Ok(b) => b,
        Err(e) => return Ok(json!({"ok": false, "code": "ALBUM_BAD_IMAGE", "detail": e})),
    };
    let ext = if png_dims(&bytes).is_some() {
        "png"
    } else if bytes.len() >= 4 && bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "jpg"
    } else {
        return Ok(json!({"ok": false, "code": "ALBUM_BAD_IMAGE"}));
    };

    let (path, mut file) = match create_unique_temp_file("album", ext) {
        Ok(v) => v,
        Err(e) => return Ok(json!({"ok": false, "code": "ALBUM_PUSH_FAILED", "detail": e})),
    };
    let guard = TempFileGuard::new(path);
    {
        use std::io::Write;
        if let Err(e) = file.write_all(&bytes) {
            return Ok(json!({"ok": false, "code": "ALBUM_PUSH_FAILED", "detail": e.to_string()}));
        }
    }
    drop(file);

    let result = if is_ios {
        let Some(xcrun) = find_xcrun() else {
            return Ok(json!({"ok": false, "code": "ALBUM_NO_XCODE"}));
        };
        let args = vec![
            "simctl".to_string(),
            "addmedia".to_string(),
            serial,
            guard.path().to_string_lossy().to_string(),
        ];
        let (code, stdout, stderr, timed_out, spawn_error) =
            run_xcrun(&xcrun, &args, Some(20_000), None).await;
        json!({
            "ok": spawn_error.is_none() && !timed_out && code == Some(0),
            "code": if spawn_error.is_none() && !timed_out && code == Some(0) { Value::Null } else { json!("ALBUM_PUSH_FAILED") },
            "detail": spawn_error.unwrap_or_else(|| format!("{stdout}{stderr}")),
        })
    } else {
        let mut searched = Vec::new();
        let Some(adb) = find_adb(&mut searched) else {
            return Ok(json!({"ok": false, "code": "ALBUM_NO_ADB"}));
        };
        let remote = format!("/sdcard/Pictures/openlumind-{}.{ext}", uuid::Uuid::new_v4());
        let args = vec![
            "-s".to_string(),
            serial.clone(),
            "push".to_string(),
            guard.path().to_string_lossy().to_string(),
            remote.clone(),
        ];
        let (code, stdout, stderr, timed_out, spawn_error) =
            run_with_timeout(&adb, &args, Some(20_000), None).await;
        if spawn_error.is_none() && !timed_out && code == Some(0) {
            let _ = run_with_timeout(
                &adb,
                &[
                    "-s".to_string(),
                    serial,
                    "shell".to_string(),
                    "am".to_string(),
                    "broadcast".to_string(),
                    "-a".to_string(),
                    "android.intent.action.MEDIA_SCANNER_SCAN_FILE".to_string(),
                    "-d".to_string(),
                    format!("file://{remote}"),
                ],
                Some(8000),
                None,
            )
            .await;
        }
        json!({
            "ok": spawn_error.is_none() && !timed_out && code == Some(0),
            "code": if spawn_error.is_none() && !timed_out && code == Some(0) { Value::Null } else { json!("ALBUM_PUSH_FAILED") },
            "detail": spawn_error.unwrap_or_else(|| format!("{stdout}{stderr}")),
        })
    };
    Ok(result)
}

/// 旧版辅助程序推送入口：目前不随包带辅助程序，如实返回不可用。
#[tauri::command]
pub async fn mobile_helper_push(serial: String) -> Result<Value, String> {
    if !is_valid_serial(&serial) {
        return Ok(json!({"ok": false, "rejected": "非法设备 serial"}));
    }
    Ok(json!({"ok": false, "code": "HELPER_UNAVAILABLE", "detail": "未随包提供移动端辅助程序"}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn encode_test_png(w: u32, h: u32, rgb: [u8; 3]) -> Vec<u8> {
        let mut img = image::RgbaImage::new(w, h);
        for pixel in img.pixels_mut() {
            *pixel = image::Rgba([rgb[0], rgb[1], rgb[2], 255]);
        }
        let dyn_img = image::DynamicImage::ImageRgba8(img);
        let mut buf = Vec::new();
        dyn_img
            .write_to(&mut Cursor::new(&mut buf), image::ImageFormat::Png)
            .unwrap();
        buf
    }

    #[test]
    fn png_dims_reads_ihdr_dimensions_and_validates_signature() {
        let mut bytes = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        bytes.extend_from_slice(b"IHDR");
        bytes.extend_from_slice(&540u32.to_be_bytes());
        bytes.extend_from_slice(&1170u32.to_be_bytes());
        assert_eq!(png_dims(&bytes), Some((540, 1170)));
        assert_eq!(png_dims(b"not a png"), None);

        // Truncated 8-byte signature or zero dimensions or missing IHDR must fail.
        let mut bad_sig = bytes.clone();
        bad_sig[7] = 0x00;
        assert_eq!(png_dims(&bad_sig), None);

        let mut bad_chunk = bytes.clone();
        bad_chunk[12..16].copy_from_slice(b"IDAT");
        assert_eq!(png_dims(&bad_chunk), None);

        let mut zero_w = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        zero_w.extend_from_slice(b"IHDR");
        zero_w.extend_from_slice(&0u32.to_be_bytes());
        zero_w.extend_from_slice(&100u32.to_be_bytes());
        assert_eq!(png_dims(&zero_w), None);
    }

    #[test]
    fn screenshot_processing_detects_all_black_and_resizes_proportionally() {
        let black = encode_test_png(200, 400, [0, 0, 0]);
        let res_black = process_screenshot_png(black, Some(100)).unwrap();
        assert!(res_black.all_black);
        assert_eq!((res_black.orig_w, res_black.orig_h), (200, 400));
        assert_eq!((res_black.image_w, res_black.image_h), (50, 100));
        assert_eq!(png_dims(&res_black.png_bytes), Some((50, 100)));

        let colored = encode_test_png(120, 80, [10, 200, 30]);
        let res_color = process_screenshot_png(colored, Some(60)).unwrap();
        assert!(!res_color.all_black);
        assert_eq!((res_color.orig_w, res_color.orig_h), (120, 80));
        assert_eq!((res_color.image_w, res_color.image_h), (60, 40));
    }

    #[test]
    fn scale_for_device_type_distinguishes_2x_and_3x_models_and_booted_json() {
        assert_eq!(scale_for_device_type("com.apple.CoreSimulator.SimDeviceType.iPad-Pro-13-inch-M4"), 2.0);
        assert_eq!(scale_for_device_type("com.apple.CoreSimulator.SimDeviceType.iPhone-SE-3rd-generation"), 2.0);
        assert_eq!(scale_for_device_type("com.apple.CoreSimulator.SimDeviceType.iPhone-11"), 2.0);
        assert_eq!(scale_for_device_type("com.apple.CoreSimulator.SimDeviceType.iPhone-XR"), 2.0);
        assert_eq!(scale_for_device_type("com.apple.CoreSimulator.SimDeviceType.iPhone-8"), 2.0);
        assert_eq!(scale_for_device_type("com.apple.CoreSimulator.SimDeviceType.iPhone-7"), 2.0);
        assert_eq!(scale_for_device_type("com.apple.CoreSimulator.SimDeviceType.iPhone-6s"), 2.0);

        assert_eq!(scale_for_device_type("com.apple.CoreSimulator.SimDeviceType.iPhone-11-Pro"), 3.0);
        assert_eq!(scale_for_device_type("com.apple.CoreSimulator.SimDeviceType.iPhone-8-Plus"), 3.0);
        assert_eq!(scale_for_device_type("com.apple.CoreSimulator.SimDeviceType.iPhone-15-Pro"), 3.0);

        let list = json!({
            "devices": {
                "com.apple.CoreSimulator.SimRuntime.iOS-18-0": [
                    { "udid": "11111111-1111-1111-1111-111111111111", "state": "Shutdown", "deviceTypeIdentifier": "com.apple.CoreSimulator.SimDeviceType.iPhone-15-Pro" },
                    { "udid": "22222222-2222-2222-2222-222222222222", "state": "Booted", "deviceTypeIdentifier": "com.apple.CoreSimulator.SimDeviceType.iPhone-11" }
                ]
            }
        });
        assert_eq!(
            find_device_type_in_simctl_json(&list, "booted").as_deref(),
            Some("com.apple.CoreSimulator.SimDeviceType.iPhone-11")
        );
        assert_eq!(find_device_type_in_simctl_json(&list, "33333333-3333-3333-3333-333333333333"), None);
    }

    #[tokio::test]
    async fn large_pipe_output_over_64kb_does_not_deadlock() {
        // 256 KiB output far exceeds the 64 KiB OS pipe buffer.
        let args = vec![
            "-c".to_string(),
            "head -c 262144 /dev/zero | tr '\\0' 'A'".to_string(),
        ];
        let out = run_process_async(
            "/bin/sh",
            &args,
            Some(5_000),
            None,
            None,
            MAX_TEXT_OUTPUT_BYTES,
            false,
        )
        .await;
        assert!(!out.timed_out, "pipe deadlocked!");
        assert_eq!(out.code, Some(0));
        assert_eq!(out.stdout.len(), 262_144);
    }

    #[tokio::test]
    async fn adb_pull_validates_workspace_mobile_dump_and_creates_dir() {
        let _roots = crate::files::roots_serial();
        let _serial = crate::test_env::EnvGuard::serial();

        let base = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("target")
            .join(format!("mi-mobile-pull-{}", std::process::id()));
        let ws = base.join("ws");
        let outside = base.join("outside");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        crate::files::register_workspace_root(ws.to_string_lossy().into_owned()).unwrap();

        // Out-of-bounds target (outside workspace / outside .openlumind/mobile-dump/) must reject.
        let bad1 = mobile_adb(
            None,
            vec!["pull".into(), "/sdcard/a.apk".into(), outside.join("a.apk").to_string_lossy().into()],
            None,
        )
        .await
        .unwrap();
        assert_eq!(bad1["ok"], false);
        assert!(bad1["rejected"].as_str().unwrap().contains(".openlumind/mobile-dump/"));

        let bad2 = mobile_adb(
            None,
            vec!["pull".into(), "/sdcard/a.apk".into(), ws.join("src/a.apk").to_string_lossy().into()],
            None,
        )
        .await
        .unwrap();
        assert_eq!(bad2["ok"], false);
        assert!(bad2["rejected"].as_str().is_some());

        // Traversal with .. must reject.
        let bad3 = mobile_adb(
            None,
            vec![
                "pull".into(),
                "/sdcard/a.apk".into(),
                format!("{}/.openlumind/mobile-dump/../../outside/a.apk", ws.display()),
            ],
            None,
        )
        .await
        .unwrap();
        assert_eq!(bad3["ok"], false);
        assert!(bad3["rejected"].as_str().is_some());

        // Symlink inside .openlumind pointing outside workspace must reject.
        #[cfg(unix)]
        {
            std::fs::create_dir_all(ws.join(".openlumind")).unwrap();
            std::os::unix::fs::symlink(&outside, ws.join(".openlumind/mobile-dump")).unwrap();
            let symlink_escape = validate_adb_pull_target(
                &ws.join(".openlumind/mobile-dump/evil.apk").to_string_lossy(),
            );
            assert!(symlink_escape.is_err());
            let _ = std::fs::remove_file(ws.join(".openlumind/mobile-dump"));
        }

        // Valid target creates .openlumind/mobile-dump/ automatically.
        let valid_target = ws.join(".openlumind/mobile-dump/app.apk");
        assert!(!valid_target.parent().unwrap().exists());
        let resolved = validate_adb_pull_target(&valid_target.to_string_lossy()).unwrap();
        assert!(valid_target.parent().unwrap().is_dir());
        assert!(has_mobile_dump_subpath(&resolved));

        // Global override flags (-H/-P/-L) and bad serials must reject.
        let bad_global = mobile_adb(None, vec!["-H".into(), "evil".into(), "devices".into()], None)
            .await
            .unwrap();
        assert_eq!(bad_global["ok"], false);
        assert!(bad_global["rejected"].as_str().is_some());

        let bad_serial = mobile_adb(Some("-bad".into()), vec!["devices".into()], None)
            .await
            .unwrap();
        assert_eq!(bad_serial["ok"], false);
        assert!(bad_serial["rejected"].as_str().is_some());

        let _ = std::fs::remove_dir_all(&base);
    }

    #[tokio::test]
    async fn simctl_blocks_spawn_erase_keychain_and_io() {
        for forbidden in [
            vec!["spawn".into(), "booted".into(), "id".into()],
            vec!["erase".into(), "all".into()],
            vec!["keychain".into(), "booted".into(), "reset".into()],
            vec!["io".into(), "booted".into(), "screenshot".into(), "/tmp/evil.png".into()],
        ] {
            let res = mobile_simctl(forbidden, None, None).await.unwrap();
            assert_eq!(res["ok"], false);
            assert!(res["rejected"].as_str().unwrap().contains("高危 simctl 子命令"), "{res}");
        }
        assert!(validate_simctl_args(&["list".into(), "devices".into(), "-j".into()]).is_ok());
        assert!(validate_simctl_args(&["boot".into(), "booted".into()]).is_ok());
        assert!(validate_simctl_args(&["install".into(), "booted".into(), "/etc/passwd".into()]).is_err());
        assert!(validate_simctl_args(&["addmedia".into(), "booted".into(), "/etc/passwd".into()]).is_err());
    }

    #[tokio::test]
    async fn adb_push_and_install_reject_sensitive_or_outside_paths_and_emulator_validates_avd() {
        let _roots = crate::files::roots_serial();
        let fake_home = std::env::temp_dir().join(format!("mi-adb-sens-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(fake_home.join(".ssh")).unwrap();
        {
            let _env = crate::test_env::EnvGuard::set(&[("HOME", Some(fake_home.to_str().unwrap()))]);
            let push_res = mobile_adb(
                None,
                vec![
                    "push".into(),
                    fake_home.join(".ssh/id_rsa").to_string_lossy().into(),
                    "/sdcard/id_rsa".into(),
                ],
                None,
            )
            .await
            .unwrap();
            assert_eq!(push_res["ok"], false);
            assert!(push_res["rejected"].as_str().unwrap().contains("push"));

            let install_res = mobile_adb(
                None,
                vec!["install".into(), "-r".into(), "/etc/passwd".into()],
                None,
            )
            .await
            .unwrap();
            assert_eq!(install_res["ok"], false);
            assert!(install_res["rejected"].as_str().unwrap().contains("install"));
        }
        let _ = std::fs::remove_dir_all(&fake_home);

        let bad_avd = mobile_emulator_start("-evil".into()).await.unwrap();
        assert_eq!(bad_avd["ok"], false);
        assert!(bad_avd["error"].as_str().unwrap().contains("avd"));

        // Non-existent UDID must error instead of silently returning 1.0.
        assert!(sim_device_scale("not-a-uuid").await.is_err());
        if Path::new("/Applications/Xcode.app/Contents/Developer").is_dir() {
            let _env = crate::test_env::EnvGuard::set(&[("DEVELOPER_DIR", None)]);
            assert!(sim_device_scale("33333333-3333-3333-3333-333333333333").await.is_err());
        }
    }

    #[tokio::test]
    async fn mobile_sim_crashes_rejects_empty_or_traversal_executable() {
        assert!(mobile_sim_crashes("booted".into(), "".into(), None, None).await.is_err());
        assert!(mobile_sim_crashes("booted".into(), "../etc".into(), None, None).await.is_err());
        assert!(mobile_sim_crashes("booted".into(), "a/b".into(), None, None).await.is_err());
        assert!(mobile_sim_crashes("not-a-uuid".into(), "MyApp".into(), None, None).await.is_err());
    }

    #[tokio::test]
    async fn mobile_push_image_validates_inputs_and_detects_jpeg_png() {
        let bad_plat = mobile_push_image("windows".into(), "abc".into(), "AA==".into()).await.unwrap();
        assert_eq!(bad_plat["code"], "ALBUM_BAD_PLATFORM");

        let bad_serial = mobile_push_image("android".into(), "-bad".into(), "AA==".into()).await.unwrap();
        assert_eq!(bad_serial["code"], "ALBUM_BAD_SERIAL");

        let bad_img = mobile_push_image("android".into(), "emulator-5554".into(), "bm90LWltYWdl".into()).await.unwrap();
        assert_eq!(bad_img["code"], "ALBUM_BAD_IMAGE");
    }

    #[tokio::test]
    async fn macos_full_xcode_exposes_coresim_when_xcode_installed() {
        let _env = crate::test_env::EnvGuard::set(&[("DEVELOPER_DIR", None)]);
        if !Path::new("/Applications/Xcode.app/Contents/Developer").is_dir() {
            return;
        }
        let value = mobile_xcode().await.expect("mobile_xcode");
        assert_eq!(value.get("coresim").and_then(Value::as_bool), Some(true), "value={value}");
        let dir = value.get("developer_dir").and_then(Value::as_str).unwrap_or("");
        assert!(dir.contains("Xcode.app"), "developer_dir={dir}");
    }

    #[tokio::test]
    async fn preferred_xcode_dir_respects_valid_developer_dir_and_skips_clt() {
        let base = std::env::temp_dir().join(format!("mi-xcode-dir-{}", uuid::Uuid::new_v4()));
        let custom = base.join("XcodeCustom.app/Contents/Developer");
        std::fs::create_dir_all(custom.join("usr/bin")).unwrap();
        std::fs::write(custom.join("usr/bin/simctl"), b"").unwrap();
        {
            let _env = crate::test_env::EnvGuard::set(&[(
                "DEVELOPER_DIR",
                Some(custom.to_str().unwrap()),
            )]);
            assert_eq!(
                preferred_xcode_developer_dir().await.as_deref(),
                Some(custom.to_string_lossy().as_ref())
            );
        }
        {
            let _env = crate::test_env::EnvGuard::set(&[("DEVELOPER_DIR", None)]);
            if Path::new("/Applications/Xcode.app/Contents/Developer").is_dir() {
                let dir = preferred_xcode_developer_dir().await.expect("应识别完整 Xcode");
                assert!(dir.contains("Xcode.app"), "dir={dir}");
            }
        }
        let _ = std::fs::remove_dir_all(&base);
    }

    #[tokio::test]
    async fn adb_result_reports_missing_binary_without_panicking() {
        let value = adb_result(None, &["version".to_string()], Some(2_000)).await;
        assert!(value.get("ok").is_some());
        assert!(value.get("stdout").is_some());
        assert!(value.get("stderr").is_some());
    }
}
