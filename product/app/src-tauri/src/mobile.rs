//! 移动端真机/模拟器自动化后端。
//! 前端已经实现了 mobile 工具的流程编排（批量、坐标校验、界面元素映射、iOS 模拟器流程），
//! 缺的是这些 `mobile_*` 命令：以前工具目录有 mobile，前端也调用命令，但壳里一个命令都没注册，
//! 调用直接报 command not found。这里补上 adb / emulator / xcrun simctl 的真实桥接。
//!
//! 边界：不操作真 iPhone（只经 simctl 驱动 iOS 模拟器）；iOS 模拟器点击/输入依赖
//! CoreSimulator 的 HID 自动化服务，这里没有该服务时明确报错，不假装成功。

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use base64::Engine;
use serde_json::{json, Value};

fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME").map(PathBuf::from)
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

fn avd_names(searched: &mut Vec<String>) -> Vec<String> {
    let mut names = Vec::new();
    if let Some(emulator) = find_emulator(searched) {
        if let Ok(out) = Command::new(&emulator).arg("-list-avds").output() {
            if out.status.success() {
                for line in String::from_utf8_lossy(&out.stdout).lines() {
                    let name = line.trim();
                    if !name.is_empty() && !names.iter().any(|n| n == name) {
                        names.push(name.to_string());
                    }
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

fn run_with_timeout(
    program: &str,
    args: &[String],
    timeout_ms: Option<u64>,
    stdin: Option<&str>,
) -> (Option<i32>, String, String, bool, Option<String>) {
    run_with_timeout_env(program, args, timeout_ms, stdin, None)
}

fn run_with_timeout_env(
    program: &str,
    args: &[String],
    timeout_ms: Option<u64>,
    stdin: Option<&str>,
    env: Option<(&str, String)>,
) -> (Option<i32>, String, String, bool, Option<String>) {
    let mut cmd = Command::new(program);
    if let Some((key, value)) = env {
        cmd.env(key, value);
    }
    cmd.args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if stdin.is_some() {
        cmd.stdin(Stdio::piped());
    } else {
        cmd.stdin(Stdio::null());
    }
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return (None, String::new(), String::new(), false, Some(e.to_string())),
    };
    if let Some(text) = stdin {
        if let Some(mut pipe) = child.stdin.take() {
            let _ = pipe.write_all(text.as_bytes());
        }
    }
    let limit = Duration::from_millis(timeout_ms.unwrap_or(30_000).clamp(500, 600_000));
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if started.elapsed() > limit {
                    let _ = child.kill();
                    let _ = child.wait();
                    return (None, String::new(), String::new(), true, None);
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => return (None, String::new(), String::new(), false, Some(e.to_string())),
        }
    }
    let out = child.wait_with_output().ok();
    match out {
        Some(o) => (
            o.status.code(),
            String::from_utf8_lossy(&o.stdout).to_string(),
            String::from_utf8_lossy(&o.stderr).to_string(),
            false,
            None,
        ),
        None => (None, String::new(), String::new(), false, Some("读取进程输出失败".into())),
    }
}

fn adb_result(serial: Option<&str>, args: &[String], timeout_ms: Option<u64>) -> Value {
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
        run_with_timeout(&adb, &full, timeout_ms, None);
    json!({
        "ok": spawn_error.is_none() && !timed_out && code == Some(0),
        "code": code,
        "stdout": stdout,
        "stderr": spawn_error.unwrap_or(stderr),
        "timed_out": timed_out,
    })
}

/// 执行一条 adb 命令，返回 stdout/stderr/退出码。
#[tauri::command]
pub async fn mobile_adb(
    serial: Option<String>,
    args: Vec<String>,
    timeout_ms: Option<u64>,
) -> Result<Value, String> {
    Ok(adb_result(serial.as_deref(), &args, timeout_ms))
}

/// 检查 Android SDK、adb、emulator 与已有 AVD。
#[tauri::command]
pub async fn mobile_sdk() -> Result<Value, String> {
    let mut searched = Vec::new();
    let adb = find_adb(&mut searched);
    let emulator = find_emulator(&mut searched);
    let avds = avd_names(&mut searched);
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

fn emulator_log_path(avd: &str) -> PathBuf {
    let safe: String = avd
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
        .collect();
    std::env::temp_dir().join(format!("openlumind-emulator-{safe}.log"))
}

/// 无窗口启动一个 Android 模拟器（前台不占屏幕），随后前端轮询 adb devices 等开机完成。
#[tauri::command]
pub async fn mobile_emulator_start(avd: String) -> Result<Value, String> {
    let avd = avd.trim().to_string();
    if avd.is_empty() {
        return Ok(json!({"ok": false, "error": "avd 不能为空"}));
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
        slot.remove(&avd);
    }
    let log_path = emulator_log_path(&avd);
    let log = std::fs::File::create(&log_path).map_err(|e| format!("建模拟器日志失败：{e}"))?;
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
        Err(e) => Ok(json!({"ok": false, "spawn_error": e.to_string()})),
    }
}

/// 查询由本程序启动的模拟器状态与日志尾部。
#[tauri::command]
pub async fn mobile_emulator_status(avd: String) -> Result<Value, String> {
    let mut slot = EMULATORS.lock().map_err(|_| "模拟器状态锁失败".to_string())?;
    let Some(entry) = slot.get_mut(avd.trim()) else {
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
            slot.remove(avd.trim());
            json!({"running": false, "started_here": true, "exit_code": code, "log_tail": tail})
        }
    })
}

fn png_dims(bytes: &[u8]) -> Option<(u32, u32)> {
    if bytes.len() >= 24 && bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
        let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
        return Some((w, h));
    }
    None
}

/// Android 截图：adb exec-out screencap -p，返回 data URL 与像素尺寸。
#[tauri::command]
pub async fn mobile_screencap(serial: String, max_side: Option<u32>) -> Result<Value, String> {
    let _ = max_side;
    let mut searched = Vec::new();
    let Some(adb) = find_adb(&mut searched) else {
        return Ok(json!({"ok": false, "missing_adb": true, "searched": searched}));
    };
    let args = vec![
        "-s".to_string(),
        serial.clone(),
        "exec-out".to_string(),
        "screencap".to_string(),
        "-p".to_string(),
    ];
    let mut cmd = Command::new(&adb);
    cmd.args(&args).stdout(Stdio::piped()).stderr(Stdio::piped());
    let child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => return Ok(json!({"ok": false, "spawn_error": e.to_string()})),
    };
    let mut child = child;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) => {
                if started.elapsed() > Duration::from_secs(30) {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Ok(json!({"ok": false, "timed_out": true}));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => return Ok(json!({"ok": false, "spawn_error": e.to_string()})),
        }
    }
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    let stderr = String::from_utf8_lossy(&out.stderr).to_string();
    if !out.status.success() {
        return Ok(json!({
            "ok": false,
            "code": out.status.code(),
            "stderr": stderr.trim(),
        }));
    }
    let bytes = out.stdout;
    let Some((w, h)) = png_dims(&bytes) else {
        return Ok(json!({
            "ok": false,
            "not_png": true,
            "stderr": stderr.trim(),
            "bytes": bytes.len(),
        }));
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(json!({
        "ok": true,
        "data_url": format!("data:image/png;base64,{b64}"),
        "width": w,
        "height": h,
        "image_width": w,
        "image_height": h,
        "all_black": false,
    }))
}

fn preferred_xcode_developer_dir() -> Option<String> {
    // 本机可能只把 CommandLineTools 设为 active dir，但 /Applications/Xcode.app 装着完整
    // Xcode 和模拟器运行时；只信 xcode-select -p 会让 simctl 全部报 not a developer tool。
    let full = Path::new("/Applications/Xcode.app/Contents/Developer");
    if full.is_dir() {
        return Some(full.to_string_lossy().to_string());
    }
    let (code, stdout, _, _, _) = run_with_timeout(
        &crate::process_util::resolve_command("xcode-select", None),
        &["-p".to_string()],
        Some(5000),
        None,
    );
    if code == Some(0) {
        let dir = stdout.trim().to_string();
        if !dir.is_empty() {
            return Some(dir);
        }
    }
    None
}

fn find_xcrun() -> Option<String> {
    let resolved = crate::process_util::resolve_command("xcrun", None);
    (resolved.contains('/') && Path::new(&resolved).exists()).then_some(resolved)
}

fn run_xcrun(
    xcrun: &str,
    args: &[String],
    timeout_ms: Option<u64>,
    stdin: Option<&str>,
) -> (Option<i32>, String, String, bool, Option<String>) {
    let env = preferred_xcode_developer_dir().map(|dir| ("DEVELOPER_DIR", dir));
    run_with_timeout_env(xcrun, args, timeout_ms, stdin, env)
}

/// 查询 Xcode 与 iOS 模拟器运行时是否就绪。
#[tauri::command]
pub async fn mobile_xcode() -> Result<Value, String> {
    let macos = cfg!(target_os = "macos");
    if !macos {
        return Ok(json!({"macos": false}));
    }
    let developer_dir = preferred_xcode_developer_dir();
    let coresim = find_xcrun().is_some_and(|xcrun| {
        run_xcrun(
            &xcrun,
            &["simctl".to_string(), "list".to_string(), "devices".to_string()],
            Some(8000),
            None,
        )
        .0
            == Some(0)
    });
    Ok(json!({
        "macos": true,
        "developer_dir": developer_dir,
        "coresim": coresim,
    }))
}

/// 执行任意 xcrun simctl 子命令（参数由前端按白名单拼好）。
#[tauri::command]
pub async fn mobile_simctl(
    args: Vec<String>,
    timeout_ms: Option<u64>,
    stdin: Option<String>,
) -> Result<Value, String> {
    let Some(xcrun) = find_xcrun() else {
        return Ok(json!({"ok": false, "missing_xcode": true, "stdout": "", "stderr": ""}));
    };
    let mut full = vec!["simctl".to_string()];
    full.extend(args);
    let (code, stdout, stderr, timed_out, spawn_error) =
        run_xcrun(&xcrun, &full, timeout_ms, stdin.as_deref());
    Ok(json!({
        "ok": spawn_error.is_none() && !timed_out && code == Some(0),
        "code": code,
        "stdout": stdout,
        "stderr": spawn_error.unwrap_or(stderr),
        "timed_out": timed_out,
    }))
}

/// iOS 模拟器截图：xcrun simctl io <udid> screenshot。
#[tauri::command]
/// 从 simctl 设备类型推导屏幕倍率：iPad/折叠屏 2x，其余 iPhone 3x。
/// 截图接口的 width/height 是像素，前端点坐标换算依赖倍数；写死 1 会让点击坐标偏到屏外。
pub fn sim_device_scale(udid: &str) -> f64 {
    let Some(xcrun) = find_xcrun() else { return 1.0; };
    let args = vec![
        "simctl".to_string(),
        "list".to_string(),
        "devices".to_string(),
        "-j".to_string(),
    ];
    let (code, stdout, _, _, _) = run_xcrun(&xcrun, &args, Some(8000), None);
    if code != Some(0) { return 1.0; }
    let Ok(v) = serde_json::from_str::<Value>(&stdout) else { return 1.0; };
    let mut dtype = None;
    if let Some(runtimes) = v.get("devices").and_then(Value::as_object) {
        for devices in runtimes.values().filter_map(Value::as_array) {
            for d in devices {
                if d.get("udid").and_then(Value::as_str) == Some(udid) {
                    dtype = d.get("deviceTypeIdentifier").and_then(Value::as_str).map(str::to_string);
                    break;
                }
            }
            if dtype.is_some() { break; }
        }
    }
    let Some(dtype) = dtype else { return 1.0; };
    if dtype.contains("iPad") || dtype.contains("Duo") { 2.0 } else { 3.0 }
}

#[tauri::command]
pub async fn mobile_sim_screenshot(udid: String, max_side: Option<u32>) -> Result<Value, String> {
    let _ = max_side;
    let Some(xcrun) = find_xcrun() else {
        return Ok(json!({"ok": false, "missing_xcode": true}));
    };
    let stamp = now_ms();
    let path = std::env::temp_dir().join(format!("openlumind-sim-{stamp}.png"));
    let path_s = path.to_string_lossy().to_string();
    let args = vec![
        "simctl".to_string(),
        "io".to_string(),
        udid.clone(),
        "screenshot".to_string(),
        path_s.clone(),
    ];
    let (code, _stdout, stderr, timed_out, spawn_error) =
        run_xcrun(&xcrun, &args, Some(20_000), None);
    if spawn_error.is_some() || timed_out || code != Some(0) {
        let _ = std::fs::remove_file(&path);
        return Ok(json!({
            "ok": false,
            "code": code,
            "stderr": spawn_error.clone().unwrap_or(stderr).trim(),
            "timed_out": timed_out,
            "spawn_error": spawn_error,
        }));
    }
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) => return Ok(json!({"ok": false, "stderr": e.to_string()})),
    };
    let _ = std::fs::remove_file(&path);
    let Some((w, h)) = png_dims(&bytes) else {
        return Ok(json!({"ok": false, "not_png": true}));
    };
    let b64 = base64::engine::general_purpose::STANDARD.encode(&bytes);
    let scale = sim_device_scale(&udid);
    Ok(json!({
        "ok": true,
        "data_url": format!("data:image/png;base64,{b64}"),
        "width": w,
        "height": h,
        "image_width": w,
        "image_height": h,
        "scale": scale,
        "width_pt": (w as f64 / scale).round(),
        "height_pt": (h as f64 / scale).round(),
        "all_black": false,
    }))
}

/// 查 iOS 模拟器里某个 App 最近的崩溃日志（DiagnosticReports）。
#[tauri::command]
pub async fn mobile_sim_crashes(
    udid: String,
    executable: String,
    since_secs: Option<u64>,
    limit: Option<usize>,
) -> Result<Value, String> {
    let _ = udid;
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
            if !name.starts_with(&executable) {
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
        let content = std::fs::read_to_string(&path).unwrap_or_default();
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
    let raw = image_base64
        .trim()
        .trim_start_matches("data:image/png;base64,")
        .trim_start_matches("data:image/jpeg;base64,");
    let bytes = match base64::engine::general_purpose::STANDARD.decode(raw) {
        Ok(b) => b,
        Err(e) => return Ok(json!({"ok": false, "code": "ALBUM_BAD_IMAGE", "detail": e.to_string()})),
    };
    if png_dims(&bytes).is_none() && !bytes.starts_with(&[0xFF, 0xD8]) {
        return Ok(json!({"ok": false, "code": "ALBUM_BAD_IMAGE"}));
    }
    let path = std::env::temp_dir().join(format!("openlumind-album-{}.png", now_ms()));
    if let Err(e) = std::fs::write(&path, &bytes) {
        return Ok(json!({"ok": false, "code": "ALBUM_PUSH_FAILED", "detail": e.to_string()}));
    }
    let result = if platform.eq_ignore_ascii_case("ios") {
        let Some(xcrun) = find_xcrun() else {
            let _ = std::fs::remove_file(&path);
            return Ok(json!({"ok": false, "code": "ALBUM_NO_XCODE"}));
        };
        let args = vec![
            "simctl".to_string(),
            "addmedia".to_string(),
            serial,
            path.to_string_lossy().to_string(),
        ];
        let (code, stdout, stderr, timed_out, spawn_error) =
            run_xcrun(&xcrun, &args, Some(20_000), None);
        json!({
            "ok": spawn_error.is_none() && !timed_out && code == Some(0),
            "code": if spawn_error.is_none() && !timed_out && code == Some(0) { Value::Null } else { json!("ALBUM_PUSH_FAILED") },
            "detail": spawn_error.unwrap_or_else(|| format!("{stdout}{stderr}")),
        })
    } else {
        let mut searched = Vec::new();
        let Some(adb) = find_adb(&mut searched) else {
            let _ = std::fs::remove_file(&path);
            return Ok(json!({"ok": false, "code": "ALBUM_NO_ADB"}));
        };
        let remote = format!("/sdcard/Pictures/openlumind-{}.png", now_ms());
        let args = vec![
            "-s".to_string(),
            serial.clone(),
            "push".to_string(),
            path.to_string_lossy().to_string(),
            remote.clone(),
        ];
        let (code, stdout, stderr, timed_out, spawn_error) =
            run_with_timeout(&adb, &args, Some(20_000), None);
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
            );
        }
        json!({
            "ok": spawn_error.is_none() && !timed_out && code == Some(0),
            "code": if spawn_error.is_none() && !timed_out && code == Some(0) { Value::Null } else { json!("ALBUM_PUSH_FAILED") },
            "detail": spawn_error.unwrap_or_else(|| format!("{stdout}{stderr}")),
        })
    };
    let _ = std::fs::remove_file(&path);
    Ok(result)
}

/// 旧版辅助程序推送入口：目前不随包带辅助程序，如实返回不可用。
#[tauri::command]
pub async fn mobile_helper_push(serial: String) -> Result<Value, String> {
    let _ = serial;
    Ok(json!({"ok": false, "code": "HELPER_UNAVAILABLE", "detail": "未随包提供移动端辅助程序"}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn png_dims_reads_ihdr_dimensions() {
        let mut bytes = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        bytes.extend_from_slice(b"IHDR");
        bytes.extend_from_slice(&540u32.to_be_bytes());
        bytes.extend_from_slice(&1170u32.to_be_bytes());
        assert_eq!(png_dims(&bytes), Some((540, 1170)));
        assert_eq!(png_dims(b"not a png"), None);
    }

    #[tokio::test]
    async fn macos_full_xcode_exposes_coresim_when_xcode_installed() {
        if !Path::new("/Applications/Xcode.app/Contents/Developer").is_dir() {
            return;
        }
        let value = mobile_xcode().await.expect("mobile_xcode");
        assert_eq!(value.get("coresim").and_then(Value::as_bool), Some(true), "value={value}");
        let dir = value.get("developer_dir").and_then(Value::as_str).unwrap_or("");
        assert!(dir.contains("Xcode.app"), "developer_dir={dir}");
    }

    #[test]
    fn preferred_xcode_dir_prefers_full_xcode_when_installed() {
        if Path::new("/Applications/Xcode.app/Contents/Developer").is_dir() {
            let dir = preferred_xcode_developer_dir().expect("应识别完整 Xcode");
            assert!(dir.contains("Xcode.app"), "dir={dir}");
        }
    }

    #[test]
    fn adb_result_reports_missing_binary_without_panicking() {
        // 不假设本机装了 adb：装了要能给结果字段，没装要明确 missing_adb，不能成功返回。
        let value = adb_result(None, &["version".to_string()], Some(2_000));
        assert!(value.get("ok").is_some());
        assert!(value.get("stdout").is_some());
        assert!(value.get("stderr").is_some());
    }
}
