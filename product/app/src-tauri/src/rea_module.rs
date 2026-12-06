//! Optional REA (Reverse Engineer Anything) module runtime management.
//!
//! 职责严格收敛为「薄壳编排」：
//! - 读写 `~/.openlumind/rea-module.json`（模块偏好、合规确认版本与崩溃自愈脏标记）；
//! - 探测宿主机 `node` 版本是否满足 `rea-agents` 的 `engines.node`（`^22.23.4 || ^24.22.1 || >=26.12.1`）；
//! - 管理 `~/.openlumind/tools/rea/` 独立 npm 前缀下的固定版本安装/卸载（不内置 Node，不碰全局 npm）；
//! - 以只读方式调用 `rea doctor --json` 透传环境与外部引擎诊断；
//! - 在应用启动自检与 `ExitRequested` 清理时执行「退出自动关闭」幂等退场（含崩溃/强杀自愈）。

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::{env_probe, mcp, process_util};

pub const DEFAULT_PINNED_VERSION: &str = "7.0.0";
pub const NODE_REQUIREMENT: &str = "^22.23.4 || ^24.22.1 || >=26.12.1";
const REA_SKILL_DIR_NAME: &str = "rea-reverse-engineering";
const REA_MCP_SERVER_NAME: &str = "rea";
const MAX_OUTPUT_SNIPPET_CHARS: usize = 8_192;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct ReaModuleState {
    pub schema_version: u32,
    pub enabled: bool,
    pub compliance_accepted_version: String,
    pub require_confirm_non_readonly: bool,
    pub auto_disable_on_exit: bool,
    /// 崩溃/强杀兜底脏标记：开启且 `auto_disable_on_exit == true` 时置 `true`；
    /// 正常关闭或退出退场完成后置 `false`。若下次启动仍见 `true`，在前端连 MCP 前自动回滚。
    pub active_session_dirty: bool,
    /// `"managed"` 或 `"custom"`。
    pub source_mode: String,
    pub custom_entry_path: String,
    pub pinned_version: String,
}

impl Default for ReaModuleState {
    fn default() -> Self {
        Self {
            schema_version: 1,
            enabled: false,
            compliance_accepted_version: String::new(),
            require_confirm_non_readonly: true,
            auto_disable_on_exit: true,
            active_session_dirty: false,
            source_mode: "managed".to_string(),
            custom_entry_path: String::new(),
            pinned_version: DEFAULT_PINNED_VERSION.to_string(),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Default)]
pub struct ReaModulePatch {
    pub enabled: Option<bool>,
    pub compliance_accepted_version: Option<String>,
    pub require_confirm_non_readonly: Option<bool>,
    pub auto_disable_on_exit: Option<bool>,
    pub active_session_dirty: Option<bool>,
    pub source_mode: Option<String>,
    pub custom_entry_path: Option<String>,
    pub pinned_version: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReaEnvProbe {
    pub node_path: Option<String>,
    pub node_version: Option<String>,
    pub node_supported: bool,
    pub node_requirement: String,
    pub npm_path: Option<String>,
    pub managed_installed: bool,
    pub managed_version: Option<String>,
    pub managed_entry: Option<String>,
    pub custom_valid: bool,
    pub custom_entry_resolved: Option<String>,
    pub custom_error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReaInstallResult {
    pub ok: bool,
    pub version: Option<String>,
    pub entry_path: Option<String>,
    pub stdout_tail: String,
    pub stderr_tail: String,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ReaDoctorReport {
    pub ok: bool,
    pub exit_code: Option<i32>,
    pub report: Option<Value>,
    pub raw_stdout: String,
    pub raw_stderr: String,
    pub error: Option<String>,
}

fn state_path_in(app_dir: &Path) -> PathBuf {
    app_dir.join("rea-module.json")
}

fn managed_root_in(app_dir: &Path) -> PathBuf {
    app_dir.join("tools").join("rea")
}

fn managed_entry_in(app_dir: &Path) -> PathBuf {
    managed_root_in(app_dir)
        .join("node_modules")
        .join("rea-agents")
        .join("scripts")
        .join("rea.mjs")
}

fn managed_pkg_json_in(app_dir: &Path) -> PathBuf {
    managed_root_in(app_dir)
        .join("node_modules")
        .join("rea-agents")
        .join("package.json")
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let tail: String = text
        .chars()
        .rev()
        .take(max_chars)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("...[truncated]\n{tail}")
}

/// 严格校验 npm semver 版本号，防止通过版本号参数注入命令或拉取任意 tarball/URL。
pub fn is_valid_semver_pin(raw: &str) -> bool {
    let s = raw.trim();
    if s.is_empty() || s.len() > 64 {
        return false;
    }
    let (core, pre) = match s.split_once('-') {
        Some((c, p)) => (c, Some(p)),
        None => (s, None),
    };
    let parts: Vec<&str> = core.split('.').collect();
    if parts.len() != 3 {
        return false;
    }
    if !parts
        .iter()
        .all(|p| !p.is_empty() && p.len() <= 8 && p.bytes().all(|b| b.is_ascii_digit()))
    {
        return false;
    }
    if let Some(p) = pre {
        if p.is_empty()
            || !p
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        {
            return false;
        }
    }
    true
}

/// 解析 `node -v` 输出（如 `v26.13.0` / `24.22.1`）。
pub fn parse_node_version(raw: &str) -> Option<(u32, u32, u32)> {
    let token = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    let core = token.split(['-', '+']).next()?;
    let mut it = core.split('.');
    let major = it.next()?.parse::<u32>().ok()?;
    let minor = it.next()?.parse::<u32>().ok()?;
    let patch = it.next()?.parse::<u32>().ok()?;
    Some((major, minor, patch))
}

/// 严格对齐 `rea-agents@7.0.0` 的 `engines.node = "^22.23.4 || ^24.22.1 || >=26.12.1"`。
/// 奇数大版本 `23.x`、`25.x` 不在官方支持区间内，必须返回 `false`。
pub fn is_supported_node_version(major: u32, minor: u32, patch: u32) -> bool {
    (major == 22 && (minor, patch) >= (23, 4))
        || (major == 24 && (minor, patch) >= (22, 1))
        || major > 26
        || (major == 26 && (minor, patch) >= (12, 1))
}

fn read_state_in(app_dir: &Path) -> ReaModuleState {
    let path = state_path_in(app_dir);
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return ReaModuleState::default();
    };
    let mut state = serde_json::from_str::<ReaModuleState>(&raw).unwrap_or_default();
    if state.source_mode != "managed" && state.source_mode != "custom" {
        state.source_mode = "managed".to_string();
    }
    if !is_valid_semver_pin(&state.pinned_version) {
        state.pinned_version = DEFAULT_PINNED_VERSION.to_string();
    }
    state
}

fn write_state_in(app_dir: &Path, state: &ReaModuleState) -> Result<(), String> {
    std::fs::create_dir_all(app_dir).map_err(|e| format!("无法创建配置目录: {e}"))?;
    let _ = mcp::restrict_to_current_user(app_dir, true);
    let path = state_path_in(app_dir);
    let text = serde_json::to_string_pretty(state)
        .map_err(|e| format!("序列化 REA 模块状态失败: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    std::fs::write(&tmp, text.as_bytes()).map_err(|e| format!("写入临时状态失败: {e}"))?;
    let _ = mcp::restrict_to_current_user(&tmp, false);
    std::fs::rename(&tmp, &path).map_err(|e| format!("替换状态文件失败: {e}"))?;
    let _ = mcp::restrict_to_current_user(&path, false);
    Ok(())
}

/// 将 `~/.openlumind/mcp.json` 中的 `"rea"` 安全加入 `disabled`，不动用户其它 MCP 服务；
/// 若现有 `mcp.json` 损坏/不可解析则拒绝覆写（与 `mcp.rs` 的零毁损原则一致）。
fn disable_rea_in_mcp_json(app_dir: &Path) -> Result<(), String> {
    let path = app_dir.join("mcp.json");
    let raw = match std::fs::read_to_string(&path) {
        Ok(s) => s,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(format!("读取 mcp.json 失败: {e}")),
    };
    if raw.trim().is_empty() {
        return Ok(());
    }
    let Ok(mut doc) = serde_json::from_str::<Value>(&raw) else {
        // 绝不把用户手改坏的 mcp.json 覆盖成空对象。
        return Err("mcp.json 当前不是合法 JSON，跳过自动禁用修改".to_string());
    };
    let Some(obj) = doc.as_object_mut() else {
        return Ok(());
    };
    let has_rea_server = obj
        .get("mcpServers")
        .and_then(Value::as_object)
        .map(|m| m.keys().any(|k| k.eq_ignore_ascii_case(REA_MCP_SERVER_NAME)))
        .unwrap_or(false);
    let disabled = obj
        .entry("disabled")
        .or_insert_with(|| Value::Array(Vec::new()));
    let Some(arr) = disabled.as_array_mut() else {
        return Ok(());
    };
    let already = arr.iter().any(|v| {
        v.as_str()
            .map(|s| s.eq_ignore_ascii_case(REA_MCP_SERVER_NAME))
            .unwrap_or(false)
    });
    if !already && has_rea_server {
        arr.push(json!(REA_MCP_SERVER_NAME));
        let formatted = serde_json::to_string_pretty(&doc)
            .map_err(|e| format!("序列化 mcp.json 失败: {e}"))?;
        let tmp = path.with_extension("json.rea-tmp");
        std::fs::write(&tmp, formatted.as_bytes()).map_err(|e| format!("写入临时 mcp.json 失败: {e}"))?;
        let _ = mcp::restrict_to_current_user(&tmp, false);
        std::fs::rename(&tmp, &path).map_err(|e| format!("替换 mcp.json 失败: {e}"))?;
        let _ = mcp::restrict_to_current_user(&path, false);
    }
    Ok(())
}

fn remove_rea_skill_in(app_dir: &Path) {
    let dir = app_dir.join("skills").join(REA_SKILL_DIR_NAME);
    if dir.exists() {
        let _ = std::fs::remove_dir_all(&dir);
    }
}

fn perform_auto_disable_in(app_dir: &Path) -> Result<bool, String> {
    let mut state = read_state_in(app_dir);
    if !state.auto_disable_on_exit || (!state.enabled && !state.active_session_dirty) {
        return Ok(false);
    }
    let _ = disable_rea_in_mcp_json(app_dir);
    remove_rea_skill_in(app_dir);
    state.enabled = false;
    state.active_session_dirty = false;
    write_state_in(app_dir, &state)?;
    Ok(true)
}

/// 启动自检钩子（`lib.rs::setup`）：若上次开启了「退出自动关闭」但进程被强杀/崩溃，
/// 在前端首次连接 MCP 之前把 REA 自动复位为关闭态，杜绝“上次没关干净下次裸奔自启”。
pub(crate) fn reconcile_on_startup() {
    let Ok(app_dir) = mcp::app_dir() else {
        return;
    };
    let state = read_state_in(&app_dir);
    if state.auto_disable_on_exit && (state.active_session_dirty || state.enabled) {
        let _ = perform_auto_disable_in(&app_dir);
    }
}

/// 退出清理钩子（`lib.rs::RunEvent::ExitRequested`，在 `mcp::stop_all()` 之后调用）：
/// 若用户勾选了「退出应用后自动关闭」，幂等执行退场清理（纯本地文件操作，不阻塞退出）。
pub(crate) fn teardown_on_exit() {
    let Ok(app_dir) = mcp::app_dir() else {
        return;
    };
    let _ = perform_auto_disable_in(&app_dir);
}

fn read_package_version(pkg_json: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(pkg_json).ok()?;
    let val = serde_json::from_str::<Value>(&raw).ok()?;
    val.get("version").and_then(Value::as_str).map(str::to_string)
}

/// 解析自定义路径：允许填 `rea` 仓库根目录（自动查找 `scripts/rea.mjs`）或直接填入口脚本文件。
pub fn resolve_custom_entry(raw: &str) -> Result<PathBuf, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("请填写本地 REA 仓库目录或 scripts/rea.mjs 路径".to_string());
    }
    let expanded = if let Some(rest) = trimmed.strip_prefix("~/") {
        let home = std::env::var_os("HOME").ok_or("无法解析主目录 HOME")?;
        PathBuf::from(home).join(rest)
    } else {
        PathBuf::from(trimmed)
    };
    let candidate = if expanded.is_dir() {
        expanded.join("scripts").join("rea.mjs")
    } else {
        expanded
    };
    if !candidate.exists() {
        return Err(format!("未找到入口文件：{}", candidate.display()));
    }
    if !candidate.is_file() {
        return Err(format!("目标不是可执行脚本文件：{}", candidate.display()));
    }
    std::fs::canonicalize(&candidate).map_err(|e| format!("无法规范化路径: {e}"))
}

fn detect_command_path(cmd: &str) -> Option<String> {
    let resolved = process_util::resolve_command(cmd, None);
    let p = Path::new(&resolved);
    if p.is_absolute() && p.is_file() {
        Some(resolved)
    } else {
        None
    }
}

fn probe_node_version(node_path: &str) -> Option<String> {
    let mut cmd = process_util::command(node_path);
    cmd.arg("-v")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    let child = cmd.spawn().ok()?;
    let out = env_probe::wait_with_timeout_pub(child, Duration::from_secs(5))?;
    if !out.status.success() {
        return None;
    }
    let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if s.is_empty() { None } else { Some(s) }
}

#[tauri::command]
pub fn rea_module_state() -> Result<ReaModuleState, String> {
    let app_dir = mcp::app_dir()?;
    Ok(read_state_in(&app_dir))
}

#[tauri::command]
pub fn rea_module_save_state(patch: ReaModulePatch) -> Result<ReaModuleState, String> {
    let app_dir = mcp::app_dir()?;
    let mut state = read_state_in(&app_dir);
    if let Some(v) = patch.enabled {
        state.enabled = v;
    }
    if let Some(v) = patch.compliance_accepted_version {
        state.compliance_accepted_version = v.trim().chars().take(64).collect();
    }
    if let Some(v) = patch.require_confirm_non_readonly {
        state.require_confirm_non_readonly = v;
    }
    if let Some(v) = patch.auto_disable_on_exit {
        state.auto_disable_on_exit = v;
    }
    if let Some(v) = patch.active_session_dirty {
        state.active_session_dirty = v;
    }
    if let Some(v) = patch.source_mode {
        if v != "managed" && v != "custom" {
            return Err(format!("不支持的运行来源：{v}"));
        }
        state.source_mode = v;
    }
    if let Some(v) = patch.custom_entry_path {
        state.custom_entry_path = v.trim().chars().take(1024).collect();
    }
    if let Some(v) = patch.pinned_version {
        let trimmed = v.trim();
        if !is_valid_semver_pin(trimmed) {
            return Err(format!("非法的 REA 版本号：{trimmed}"));
        }
        state.pinned_version = trimmed.to_string();
    }
    write_state_in(&app_dir, &state)?;
    Ok(state)
}

#[tauri::command]
pub async fn rea_probe_env(custom_entry: Option<String>) -> Result<ReaEnvProbe, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<ReaEnvProbe, String> {
        let app_dir = mcp::app_dir()?;
        let state = read_state_in(&app_dir);
        let node_path = detect_command_path("node");
        let npm_path = detect_command_path("npm");
        let node_version = node_path.as_deref().and_then(probe_node_version);
        let node_supported = node_version
            .as_deref()
            .and_then(parse_node_version)
            .map(|(ma, mi, pa)| is_supported_node_version(ma, mi, pa))
            .unwrap_or(false);

        let managed_entry = managed_entry_in(&app_dir);
        let managed_installed = managed_entry.is_file();
        let managed_version = if managed_installed {
            read_package_version(&managed_pkg_json_in(&app_dir))
        } else {
            None
        };

        let custom_raw = custom_entry
            .as_deref()
            .unwrap_or(&state.custom_entry_path)
            .trim();
        let (custom_valid, custom_entry_resolved, custom_error) = if custom_raw.is_empty() {
            (false, None, None)
        } else {
            match resolve_custom_entry(custom_raw) {
                Ok(p) => (true, Some(p.to_string_lossy().into_owned()), None),
                Err(e) => (false, None, Some(e)),
            }
        };

        Ok(ReaEnvProbe {
            node_path,
            node_version,
            node_supported,
            node_requirement: NODE_REQUIREMENT.to_string(),
            npm_path,
            managed_installed,
            managed_version,
            managed_entry: if managed_installed {
                Some(managed_entry.to_string_lossy().into_owned())
            } else {
                None
            },
            custom_valid,
            custom_entry_resolved,
            custom_error,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn rea_install_managed(version: Option<String>) -> Result<ReaInstallResult, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<ReaInstallResult, String> {
        let app_dir = mcp::app_dir()?;
        let ver = version
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(DEFAULT_PINNED_VERSION);
        if !is_valid_semver_pin(ver) {
            return Err(format!("非法的 REA 版本号：{ver}"));
        }
        let node_path = detect_command_path("node")
            .ok_or_else(|| "未检测到本机 Node.js，请先安装 Node.js 22.23.4+ / 24.22.1+ / 26.12.1+".to_string())?;
        let node_ver = probe_node_version(&node_path)
            .ok_or_else(|| format!("无法读取 Node.js 版本（{node_path}）"))?;
        let supported = parse_node_version(&node_ver)
            .map(|(ma, mi, pa)| is_supported_node_version(ma, mi, pa))
            .unwrap_or(false);
        if !supported {
            return Err(format!(
                "当前 Node.js 版本为 {node_ver}，不满足 REA 要求（{NODE_REQUIREMENT}）"
            ));
        }
        let npm_path = detect_command_path("npm")
            .ok_or_else(|| "未检测到本机 npm，请先确认 Node.js / npm 安装完整".to_string())?;

        let target_dir = managed_root_in(&app_dir);
        std::fs::create_dir_all(&target_dir)
            .map_err(|e| format!("无法创建本地扩展目录 {}: {e}", target_dir.display()))?;
        let _ = mcp::restrict_to_current_user(&target_dir, true);

        let pkg_spec = format!("rea-agents@{ver}");
        let mut cmd = process_util::command(&npm_path);
        cmd.args(["install", "--no-audit", "--no-fund", "--prefix"])
            .arg(&target_dir)
            .arg(&pkg_spec)
            .env("PATH", process_util::augmented_path(None))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let child = cmd
            .spawn()
            .map_err(|e| format!("启动 npm 安装失败（{npm_path}）: {e}"))?;
        let Some(output) = env_probe::wait_with_timeout_pub(child, Duration::from_secs(180)) else {
            return Ok(ReaInstallResult {
                ok: false,
                version: None,
                entry_path: None,
                stdout_tail: String::new(),
                stderr_tail: String::new(),
                error: Some("npm 安装超时（超过 180 秒），请检查网络或代理设置后重试".to_string()),
            });
        };

        let stdout_tail = truncate_chars(
            &String::from_utf8_lossy(&output.stdout),
            MAX_OUTPUT_SNIPPET_CHARS,
        );
        let stderr_tail = truncate_chars(
            &String::from_utf8_lossy(&output.stderr),
            MAX_OUTPUT_SNIPPET_CHARS,
        );
        let entry = managed_entry_in(&app_dir);
        let installed_ver = read_package_version(&managed_pkg_json_in(&app_dir));
        if !output.status.success() || !entry.is_file() {
            return Ok(ReaInstallResult {
                ok: false,
                version: installed_ver,
                entry_path: None,
                stdout_tail,
                stderr_tail,
                error: Some(format!(
                    "安装 rea-agents@{ver} 失败（退出码 {:?}）",
                    output.status.code()
                )),
            });
        }

        let mut state = read_state_in(&app_dir);
        state.pinned_version = installed_ver.clone().unwrap_or_else(|| ver.to_string());
        let _ = write_state_in(&app_dir, &state);

        Ok(ReaInstallResult {
            ok: true,
            version: installed_ver,
            entry_path: Some(entry.to_string_lossy().into_owned()),
            stdout_tail,
            stderr_tail,
            error: None,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

fn uninstall_managed_in(app_dir: &Path) -> Result<(), String> {
    let target = managed_root_in(app_dir);
    let Ok(meta) = std::fs::symlink_metadata(&target) else {
        return Ok(());
    };
    if meta.file_type().is_symlink() {
        return Err("拒绝删除：目标目录为符号链接，请手动检查 ~/.openlumind/tools/rea".to_string());
    }
    let canon_app = std::fs::canonicalize(app_dir).map_err(|e| format!("无法校验配置目录: {e}"))?;
    let canon_target = std::fs::canonicalize(&target).map_err(|e| format!("无法校验目标目录: {e}"))?;
    if !canon_target.starts_with(&canon_app) {
        return Err("拒绝删除：目标目录超出 OpenLumind 配置根边界".to_string());
    }
    std::fs::remove_dir_all(&canon_target).map_err(|e| format!("卸载本地 REA 运行时失败: {e}"))
}

#[tauri::command]
pub async fn rea_uninstall_managed() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let app_dir = mcp::app_dir()?;
        uninstall_managed_in(&app_dir)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn rea_run_doctor(custom_entry: Option<String>) -> Result<ReaDoctorReport, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<ReaDoctorReport, String> {
        let app_dir = mcp::app_dir()?;
        let state = read_state_in(&app_dir);
        let node_path = detect_command_path("node")
            .ok_or_else(|| "未检测到本机 Node.js".to_string())?;

        let entry = if let Some(raw) = custom_entry.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            resolve_custom_entry(raw)?
        } else if state.source_mode == "custom" && !state.custom_entry_path.trim().is_empty() {
            resolve_custom_entry(&state.custom_entry_path)?
        } else {
            let managed = managed_entry_in(&app_dir);
            if !managed.is_file() {
                return Err("本地 REA 运行时未安装，请先安装或指定自定义路径".to_string());
            }
            managed
        };

        let mut cmd = process_util::command(&node_path);
        cmd.arg(&entry)
            .args(["doctor", "--json"])
            .env("PATH", process_util::augmented_path(None))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let child = cmd
            .spawn()
            .map_err(|e| format!("执行 rea doctor 失败: {e}"))?;
        let Some(output) = env_probe::wait_with_timeout_pub(child, Duration::from_secs(30)) else {
            return Ok(ReaDoctorReport {
                ok: false,
                exit_code: None,
                report: None,
                raw_stdout: String::new(),
                raw_stderr: String::new(),
                error: Some("rea doctor 执行超时（超过 30 秒）".to_string()),
            });
        };

        let stdout_full = String::from_utf8_lossy(&output.stdout).to_string();
        let stderr_full = String::from_utf8_lossy(&output.stderr).to_string();
        let exit_code = output.status.code();
        // 阶段 0 P0-7 实测：当本机未配 Ghidra 等可选引擎时，`rea doctor --json` 返回 rc=1
        // 但 stdout 是完整的合法 JSON 诊断报告。因此只要 JSON 可解析即视为体检成功返回。
        let parsed = serde_json::from_str::<Value>(stdout_full.trim()).ok();
        let ok = parsed.is_some();
        let error = if ok {
            None
        } else {
            Some(format!(
                "rea doctor 未返回合法 JSON（退出码 {:?}）",
                exit_code
            ))
        };

        Ok(ReaDoctorReport {
            ok,
            exit_code,
            report: parsed,
            raw_stdout: truncate_chars(&stdout_full, MAX_OUTPUT_SNIPPET_CHARS),
            raw_stderr: truncate_chars(&stderr_full, MAX_OUTPUT_SNIPPET_CHARS),
            error,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "openlumind-rea-test-{tag}-{}-{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn node_version_support_matches_rea_engines_contract() {
        // 22.x boundary
        assert!(!is_supported_node_version(22, 23, 3));
        assert!(is_supported_node_version(22, 23, 4));
        assert!(is_supported_node_version(22, 24, 0));
        // odd major 23.x and 25.x are explicitly NOT in ^22.23.4 || ^24.22.1 || >=26.12.1
        assert!(!is_supported_node_version(23, 99, 0));
        assert!(!is_supported_node_version(25, 0, 0));
        // 24.x boundary
        assert!(!is_supported_node_version(24, 22, 0));
        assert!(is_supported_node_version(24, 22, 1));
        assert!(is_supported_node_version(24, 23, 0));
        // 26.x+ boundary
        assert!(!is_supported_node_version(26, 12, 0));
        assert!(is_supported_node_version(26, 12, 1));
        assert!(is_supported_node_version(26, 13, 0));
        assert!(is_supported_node_version(27, 0, 0));

        assert_eq!(parse_node_version("v26.13.0\n"), Some((26, 13, 0)));
        assert_eq!(parse_node_version("22.23.4-nightly.1"), Some((22, 23, 4)));
        assert_eq!(parse_node_version("bad"), None);
    }

    #[test]
    fn semver_pin_rejects_injection_and_urls() {
        assert!(is_valid_semver_pin("7.0.0"));
        assert!(is_valid_semver_pin("7.1.2-rc.1"));
        assert!(!is_valid_semver_pin(""));
        assert!(!is_valid_semver_pin("latest"));
        assert!(!is_valid_semver_pin("https://evil.example/pkg.tgz"));
        assert!(!is_valid_semver_pin("7.0.0; rm -rf /"));
        assert!(!is_valid_semver_pin("../evil"));
    }

    #[test]
    fn auto_disable_reconciles_mcp_json_and_removes_skill_without_touching_other_servers() {
        let dir = temp_dir("reconcile");
        let skill_dir = dir.join("skills").join(REA_SKILL_DIR_NAME);
        std::fs::create_dir_all(&skill_dir).unwrap();
        std::fs::write(skill_dir.join("SKILL.md"), "# rea skill").unwrap();

        let mcp_json = json!({
            "mcpServers": {
                "other": { "command": "echo", "args": ["ok"] },
                "rea": { "command": "/opt/homebrew/bin/node", "args": ["rea.mjs", "mcp"] }
            },
            "disabled": ["legacy"]
        });
        std::fs::write(
            dir.join("mcp.json"),
            serde_json::to_string_pretty(&mcp_json).unwrap(),
        )
        .unwrap();

        let dirty_state = ReaModuleState {
            enabled: true,
            auto_disable_on_exit: true,
            active_session_dirty: true,
            ..ReaModuleState::default()
        };
        write_state_in(&dir, &dirty_state).unwrap();

        let changed = perform_auto_disable_in(&dir).unwrap();
        assert!(changed);

        let after_state = read_state_in(&dir);
        assert!(!after_state.enabled);
        assert!(!after_state.active_session_dirty);
        assert!(!skill_dir.exists());

        let after_mcp: Value =
            serde_json::from_str(&std::fs::read_to_string(dir.join("mcp.json")).unwrap()).unwrap();
        assert!(after_mcp["mcpServers"]["other"].is_object());
        assert!(after_mcp["mcpServers"]["rea"].is_object());
        let disabled: Vec<&str> = after_mcp["disabled"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(Value::as_str)
            .collect();
        assert!(disabled.contains(&"legacy"));
        assert!(disabled.contains(&"rea"));

        // 幂等性：再跑一次不重复添加也不报错。
        let second = perform_auto_disable_in(&dir).unwrap();
        assert!(!second);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn broken_mcp_json_is_never_clobbered_during_auto_disable() {
        let dir = temp_dir("broken-mcp");
        let broken_raw = "{ \"mcpServers\": { \"other\": broken }";
        std::fs::write(dir.join("mcp.json"), broken_raw).unwrap();
        let state = ReaModuleState {
            enabled: true,
            auto_disable_on_exit: true,
            active_session_dirty: true,
            ..ReaModuleState::default()
        };
        write_state_in(&dir, &state).unwrap();

        assert!(perform_auto_disable_in(&dir).unwrap());
        assert_eq!(
            std::fs::read_to_string(dir.join("mcp.json")).unwrap(),
            broken_raw
        );
        assert!(!read_state_in(&dir).enabled);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn custom_entry_resolves_repo_root_or_script_and_rejects_missing() {
        let dir = temp_dir("custom-entry");
        let scripts = dir.join("scripts");
        std::fs::create_dir_all(&scripts).unwrap();
        let entry = scripts.join("rea.mjs");
        std::fs::write(&entry, "// stub").unwrap();

        let from_root = resolve_custom_entry(&dir.to_string_lossy()).unwrap();
        let from_file = resolve_custom_entry(&entry.to_string_lossy()).unwrap();
        assert_eq!(from_root, from_file);

        assert!(resolve_custom_entry("").is_err());
        assert!(resolve_custom_entry(&dir.join("missing.mjs").to_string_lossy()).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn uninstall_managed_deletes_only_tools_rea_and_rejects_symlink() {
        let dir = temp_dir("uninstall");
        let managed = managed_root_in(&dir);
        std::fs::create_dir_all(&managed).unwrap();
        std::fs::write(managed.join("marker"), "ok").unwrap();

        uninstall_managed_in(&dir).unwrap();
        assert!(!managed.exists());

        #[cfg(unix)]
        {
            let outside = temp_dir("outside");
            std::fs::create_dir_all(dir.join("tools")).unwrap();
            std::os::unix::fs::symlink(&outside, &managed).unwrap();
            assert!(uninstall_managed_in(&dir).is_err());
            assert!(outside.exists());
            let _ = std::fs::remove_file(&managed);
            let _ = std::fs::remove_dir_all(&outside);
        }

        let _ = std::fs::remove_dir_all(&dir);
    }
}
