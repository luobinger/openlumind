//! Integrated terminal backed by a real PTY.
//!
//! Each terminal owns a pseudo-terminal running the user's login shell. Bytes
//! the shell writes are streamed to the frontend over a Tauri [`Channel`]; the
//! frontend (xterm.js) sends keystrokes back via [`term_write`] and window
//! resizes via [`term_resize`].

use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::sync::{Arc, Condvar, Mutex};

use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;

/// Events streamed to the frontend for a single terminal session.
#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TermEvent {
    /// A chunk of output from the shell, UTF-8 decoded on complete-char
    /// boundaries (multibyte chars split across PTY reads are reassembled).
    Data { data: String },
    /// Effective sandbox mode for this PTY (`"seatbelt"`, `"bwrap"`, or `"none"`).
    Sandbox {
        sandbox: String,
        requested: bool,
        #[serde(rename = "sandboxBroken")]
        sandbox_broken: bool,
    },
    /// The shell process exited; the terminal is done.
    ///
    /// `code` / `signal` 可能为 `None`（进程被外部回收、PTY 读端先关闭且短轮询内没等到
    /// 退出状态）。这时前端应显示「退出状态未知」，不能把 `None` 当成 0——「没拿到退出码」
    /// 和「成功退出」混成同一个值，正是把失败命令报成绿色的那种缺陷。
    Exit {
        code: Option<i32>,
        signal: Option<String>,
        /// `eof`（正常读到 EOF）、`read_error`（PTY 读失败）或 `closed`（会话被显式关闭）。
        reason: String,
        error: Option<String>,
    },
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AdoptedTerm {
    pub id: u32,
    pub label: String,
    pub cwd: String,
    pub cols: u16,
    pub rows: u16,
    pub meta: Option<String>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ReviveTerm {
    pub label: String,
    pub cwd: String,
    pub content: String,
    pub saved_at: u64,
    pub meta: Option<String>,
}

#[derive(Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct TermSecretEnv {
    #[serde(default)]
    pub names: Vec<String>,
}

struct Term {
    output_spool: Arc<Mutex<crate::output_spool::OutputSpool>>,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    label: String,
    cwd: String,
    cols: u16,
    rows: u16,
    meta: Option<String>,
    channel: Arc<Mutex<Option<Channel<TermEvent>>>>,
    paused: Arc<(Mutex<bool>, Condvar)>,
    scrollback: Arc<Mutex<VecDeque<u8>>>,
    sandbox: String,
    sandbox_requested: bool,
}

const MAX_SCROLLBACK_BYTES: usize = 64 * 1024;

/// 终端完整输出的落盘提示。N 是已捕获的**原始字节数**（不是字符数、不是行数），
/// 与文件写入回执同一口径：凡是要给模型/用户看的大小，都必须能按字节复算。
fn terminal_spool_note(path: &str, bytes: u64) -> String {
    format!("[完整终端输出: {path}（{bytes} 字节）]")
}

fn spool_pty_output(spool: &Mutex<crate::output_spool::OutputSpool>, channel: &Mutex<Option<Channel<TermEvent>>>, bytes: &[u8]) {
    let message = match spool.lock() {
        Ok(mut output) => {
            let had_path = output.path.is_some();
            let persistent = output.is_persistent();
            match output.append(bytes) {
                Err(error) => Some(format!("\r\n[{error}]\r\n")),
                // 持久化终端从第一个字节起就有磁盘历史，不在这里刷路径；只有非持久化
                // spool 越过 2 MB/3 万行阈值时才提示一次完整输出位置（带字节数口径）。
                Ok(()) if !had_path && !persistent => output.path.as_ref().map(|path| {
                    format!("\r\n{}\r\n", terminal_spool_note(&path.display().to_string(), output.total_bytes()))
                }),
                _ => None,
            }
        }
        Err(_) => Some("\r\n[OUTPUT_SPOOL: state poisoned]\r\n".into()),
    };
    if let Some(data) = message {
        if let Ok(channel) = channel.lock() { if let Some(channel) = channel.as_ref() { let _ = channel.send(TermEvent::Data { data }); } }
    }
}

/// 把 PTY 子进程从表里摘下并取退出状态。PTY 读到 EOF 时 shell 通常已经退出，但
/// fork 出去的后台进程可能短暂持有 fd；最多等 2 秒，等不到就返回 `None`（「未知」
/// 而不是伪造 0）。随后 `Term::drop` 负责杀掉仍然活着的子进程。
fn take_exit_status(terms: &Arc<Mutex<Inner>>, id: u32) -> (Option<i32>, Option<String>) {
    let removed = terms
        .lock()
        .ok()
        .and_then(|mut inner| inner.terms.remove(&id));
    let Some(mut term) = removed else { return (None, None); };
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(2000);
    let status = loop {
        match term.child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if std::time::Instant::now() < deadline => {
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
            _ => break None,
        }
    };
    drop(term);
    match status {
        Some(status) => (
            Some(status.exit_code() as i32),
            status.signal().map(str::to_string),
        ),
        None => (None, None),
    }
}

#[tauri::command]
pub fn term_output_spool(state: State<TerminalState>, id: u32) -> Result<Option<String>, String> {
    let state = state.inner.lock().map_err(|_| "terminal state poisoned")?;
    let term = state.terms.get(&id).ok_or("no such terminal")?;
    let spool = term.output_spool.lock().map_err(|_| "output spool poisoned")?;
    Ok(spool.path.as_ref().map(|path| path.to_string_lossy().into_owned()))
}

/// 一页 PTY 磁盘历史。字节模式按 `offset`，行模式按 `line`（0 起）；两者都返回
/// 总字节/总行数与明确的 `complete/truncated`，前端据此决定是否继续翻页。
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TermHistoryPage {
    pub id: u32,
    pub mode: &'static str,
    pub text: String,
    pub start: u64,
    pub next: u64,
    pub total: u64,
    pub total_bytes: u64,
    pub total_lines: u64,
    pub dropped_lines: u64,
    pub complete: bool,
    pub truncated: bool,
    pub spool_path: Option<String>,
    /// 内存里的实时窗口大小（常态是 64 KiB 上限），磁盘历史不受它限制。
    pub live_scrollback_bytes: usize,
}

/// 按页读取终端磁盘历史。实时窗口仍只保留 64 KiB；这个 IPC 读的是同目录下的
/// 私有 spool 文件，因此重载/翻页可以拿到完整历史，而不只是最后 64 KiB。
#[tauri::command(async)]
pub fn term_history_page(
    state: State<TerminalState>,
    id: u32,
    offset: Option<u64>,
    line: Option<u64>,
    lines: Option<u64>,
    max_bytes: Option<u64>,
) -> Result<TermHistoryPage, String> {
    let (spool, live_scrollback_bytes) = {
        let inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
        let term = inner.terms.get(&id).ok_or("no such terminal")?;
        let live = term.scrollback.lock().map(|scrollback| scrollback.len()).unwrap_or(0);
        (term.output_spool.clone(), live)
    };
    let spool = spool.lock().map_err(|_| "output spool poisoned")?;
    let max_bytes = max_bytes
        .unwrap_or(256 * 1024)
        .clamp(1, crate::output_spool::MAX_PAGE_BYTES as u64) as usize;
    let (page, mode) = match line {
        Some(line) => (spool.page_lines(line, lines.unwrap_or(2000), max_bytes)?, "lines"),
        None => (spool.page_bytes(offset.unwrap_or(0), max_bytes)?, "bytes"),
    };
    Ok(TermHistoryPage {
        id,
        mode,
        text: page.text,
        start: page.start,
        next: page.next,
        total: page.total,
        total_bytes: page.total_bytes,
        total_lines: page.total_lines,
        dropped_lines: page.dropped_lines,
        complete: page.complete,
        truncated: page.truncated,
        spool_path: spool.path.as_ref().map(|path| path.to_string_lossy().into_owned()),
        live_scrollback_bytes,
    })
}

pub(crate) fn validated_command_cwd(cwd: &str) -> Result<std::path::PathBuf, String> {
    let path = crate::files::require_inside_workspace(cwd, true)?;
    if !path.is_dir() { return Err("COMMAND_CWD: expected an existing directory".into()); }
    Ok(path)
}

#[cfg(test)]
mod wave2_cwd_tests {
    use super::*;

    /// 终端回执的大小口径与文件写入一致：字节数，不是字符数/行数。中文路径的
    /// 字节数差异不能混进「已捕获 N 字节」这个数。
    #[test]
    fn terminal_spool_note_reports_the_captured_byte_count() {
        assert_eq!(terminal_spool_note("/tmp/out.log", 4096), "[完整终端输出: /tmp/out.log（4096 字节）]");
        assert_eq!(terminal_spool_note("/tmp/中文.log", 0), "[完整终端输出: /tmp/中文.log（0 字节）]");
    }

    #[test]
    fn cwd_validation_is_independent_and_does_not_follow_sensitive_symlinks() {
        let process_cwd = std::env::current_dir().unwrap();
        let root = std::env::temp_dir().join(format!("wave2-cwd-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        assert_eq!(validated_command_cwd(root.to_str().unwrap()).unwrap(), std::fs::canonicalize(&root).unwrap());
        std::fs::write(root.join("file"), "data").unwrap();
        assert!(validated_command_cwd(root.join("file").to_str().unwrap()).is_err());
        #[cfg(unix)]
        {
            let sensitive = std::path::PathBuf::from(std::env::var("HOME").unwrap()).join(".lumind");
            std::os::unix::fs::symlink(sensitive, root.join("escape")).unwrap();
            assert!(validated_command_cwd(root.join("escape").to_str().unwrap()).is_err());
        }
        assert_eq!(std::env::current_dir().unwrap(), process_cwd);
        std::fs::remove_dir_all(root).unwrap();
    }
}

// Kill the shell whenever a Term is dropped — so clearing the table (on reload /
// app exit) reaps the child process and its reader thread (which exits on EOF),
// instead of leaving zombie shells to pile up over a long session.
impl Drop for Term {
    fn drop(&mut self) {
        let _ = self.child.kill();
        // Reap it so the killed shell doesn't linger as a zombie (matches how the
        // LSP/DAP child processes are torn down).
        let _ = self.child.wait();
    }
}

#[derive(Default)]
pub struct TerminalState {
    // Arc 是为了让 PTY reader 线程也能拿到表：shell 自行退出时（用户敲 exit、服务被
    // Ctrl-C、进程崩了）由它把条目摘掉，从而触发 Term::drop 回收子进程和 PTY fd。
    // 在此之前只有 term_close / reset_all 会移除条目，也就是说**用户不手动关闭那个
    // 页签，僵尸进程和 fd 就一直挂着**。
    inner: Arc<Mutex<Inner>>,
}

impl TerminalState {
    /// Kill every shell and clear the table — reaps a previous page session on
    /// webview reload and on app exit.
    pub fn reset_all(&self) {
        // Drain + reap on a DETACHED thread — Term::drop does kill()+blocking wait() per
        // shell, which stalled the caller (boot cleanup_stale / app exit). Off-thread = instant.
        let drained: Vec<Term> = match self.inner.lock() {
            Ok(mut inner) => std::mem::take(&mut inner.terms).into_values().collect(),
            Err(_) => return,
        };
        if !drained.is_empty() {
            std::thread::spawn(move || drop(drained));
        }
    }

    /// Kill every shell and wait up to `timeout` for cleanup to finish before process exit.
    pub fn reset_all_blocking(&self, timeout: std::time::Duration) {
        let drained: Vec<Term> = match self.inner.lock() {
            Ok(mut inner) => std::mem::take(&mut inner.terms).into_values().collect(),
            Err(_) => return,
        };
        if drained.is_empty() {
            return;
        }
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            drop(drained);
            let _ = tx.send(());
        });
        let _ = rx.recv_timeout(timeout);
    }
}

#[derive(Default)]
struct Inner {
    next_id: u32,
    terms: HashMap<u32, Term>,
    revive: Vec<ReviveTerm>,
}

/// 终端用哪个解释器——**和 run_cmd 走同一份决定**。
///
/// 以前这里另起炉灶读 COMSPEC，于是同一个决定被抄成两份：装了 Git for Windows 的
/// 机器上 run_cmd 跑 bash，而终端跑 cmd.exe。每轮注入给模型的平台说明只说一句
/// 「run_cmd 与终端都由 bash 执行（POSIX 语法）」——对前者是真的，对后者是假的。
/// 模型于是往终端里写 `PORT=3000 npm run dev`、`cd api; python app.py`，
/// 而本该保护它的那段「; 不是分隔符 / $VAR 不展开」的警告正好在这种机器上被关掉。
///
/// ShellPlan 的 interactive 字段就是为这里准备的（它的注释写着），但一直零消费者。
fn shell_plan_for_pty() -> crate::shell_env::ShellPlan {
    crate::shell_env::plan()
}

/// Spawn a new shell in a PTY and start streaming its output to `on_event`.
/// Returns an id used by the other `term_*` commands.
#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn term_open(
    state: State<TerminalState>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    label: Option<String>,
    meta: Option<String>,
    shell: Option<String>,
    secret_env: Option<TermSecretEnv>,
    coalesce_ms: Option<u64>,
    sandbox: Option<bool>,
    on_event: Channel<TermEvent>,
) -> Result<u32, String> {
    let cwd = cwd.map(|path| validated_command_cwd(&path).map(|resolved| resolved.to_string_lossy().into_owned())).transpose()?;
    let pty_system = native_pty_system();
    let cols = cols.max(1);
    let rows = rows.max(1);
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    let caps = crate::shell_env::capabilities();
    let _plan = match shell.as_deref() {
        Some("pwsh") => caps.pwsh.unwrap_or_else(shell_plan_for_pty),
        Some("bash") => caps.bash.unwrap_or_else(shell_plan_for_pty),
        _ => shell_plan_for_pty(),
    };
    let use_sandbox = sandbox
        .unwrap_or_else(|| label.as_deref().is_some_and(|l| l.starts_with('▶')));
    let (mut cmd, sandbox_kind) = build_pty_command(&_plan, cwd.as_deref(), use_sandbox);
    // Git Bash 少了这三个变量会静默出错：它会把原生工具的开关（/FO、/TN）当路径改写。
    // tasks.rs 那条链路早就在做了，终端这条一直漏着。
    for (k, v) in crate::shell_env::posix_shim_env(&_plan.kind, &_plan.program) {
        cmd.env(k, v);
    }
    // Windows: force the console to UTF-8 so Chinese / non-ASCII output isn't GBK(936)
    // mojibake (this terminal decodes bytes as UTF-8). cmd.exe → `/K chcp 65001`;
    // PowerShell → chcp + set [Console]::OutputEncoding (chcp alone doesn't fix PS output).
    #[cfg(windows)]
    {
        // 这段只对 cmd/PowerShell 成立：给 Git Bash 塞 /K chcp 会被当成参数。
        // 判据用 plan.kind，别再各自猜解释器——那正是这条 bug 的来源。
        let sh = _plan.program.to_lowercase();
        let _is_cmdish = _plan.kind == "cmd";
        if !_is_cmdish {
            // Git Bash：UTF-8 靠 locale 环境（上面 utf8_locale_env 已经设过），
            // 不需要也不能用 chcp / -NoExit 这套。
        } else if sh.contains("powershell") || sh.contains("pwsh") {
            cmd.arg("-NoExit");
            cmd.arg("-Command");
            cmd.arg("chcp 65001 > $null; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $OutputEncoding = [System.Text.Encoding]::UTF8");
        } else {
            // **不再补 /K**：上面那个 interactive 循环已经加过一次（cmd 的 plan 就是
            // `["/K"]`）。重复的后果是终端一开就顶一句「'/K' 不是内部或外部命令」，
            // 而 chcp 从来没执行过 —— 代码页停在 936，然后这个终端按严格 UTF-8 解码，
            // 直写 UTF-8 字节的程序（Go / MSYS 那类）就是乱码。
            // 只影响没装 Git for Windows 的机器（那时才会走 cmd 兜底）。
            cmd.arg("chcp 65001>nul");
        }
    }
    let initial_cwd = cwd.clone().unwrap_or_default();
    if let Some(dir) = cwd.filter(|d| !d.is_empty()) {
        cmd.cwd(&dir);
        // Full toolchain PATH (a Finder-launched app inherits a minimal PATH) + auto-activate a
        // project venv, so `python`/`pip`/`pytest` in THIS terminal resolve INTO it. An AI-installed
        // env then persists across restarts instead of looking "lost" and getting reinstalled.
        cmd.env(
            "PATH",
            crate::process_util::augmented_path(Some(dir.as_str())),
        );
        for name in [".venv", "venv"] {
            let venv = std::path::Path::new(&dir).join(name);
            let has_venv = if cfg!(windows) {
                venv.join("Scripts/activate").exists() || venv.join("Scripts/activate.bat").exists()
            } else {
                venv.join("bin/activate").exists()
            };
            if has_venv {
                cmd.env("VIRTUAL_ENV", venv.to_string_lossy().to_string());
                cmd.env_remove("PYTHONHOME");
                break;
            }
        }
    }
    // TERM 按**解释器**分，不按平台分。
    //
    // 以前 Windows 一律 dumb。但 Windows 用的是 ConPTY——真 PTY，支持 VT 序列——
    // 而 dumb 正是 bubbletea / ncurses / vim / top 用来判定「不要进全屏模式」的信号。
    // 工具描述把 run_in_terminal 定位成「真 TTY，这些程序都归这里」，结果它们一进去
    // 就主动降级。cmd.exe 下保守留 dumb（它的 VT 支持要按版本开），bash 下给全套。
    let _term = if crate::shell_env::plan().kind == "cmd" { "dumb" } else { "xterm-256color" };
    cmd.env("TERM", _term);
    // 以前这里无条件写死 en_US.UTF-8，把用户自己配的 zh_CN.UTF-8 / ja_JP.UTF-8 也一起
    // 顶掉了（排序、月份名、报错语言都会跟着变）。现在只在**一个 locale 都没有**时才补。
    //
    // 判定读的是本进程的环境，这是对的：CommandBuilder::new 的 envs 就是从
    // std::env::vars_os() 拷过来的（portable-pty 的 get_base_env），父进程有什么子进程
    // 就有什么——判定看到的和子进程实际拿到的是同一份。
    for (k, v) in crate::process_util::utf8_locale_env() {
        cmd.env(k, v);
    }
    // 颜色那组原来整个按平台 cfg 掉了。判据同样该是解释器：Git Bash 下这些照样有用。
    if _term != "dumb" {
        cmd.env("CLICOLOR", "1");
        cmd.env("CLICOLOR_FORCE", "1");
        cmd.env("LSCOLORS", "ExGxFxdaCxDaDahbadacec");
        cmd.env("COLORTERM", "truecolor");
        cmd.env("PROMPT_EOL_MARK", "");
    }

    if let Some(se) = secret_env {
        if !se.names.is_empty() {
            if let Ok(resolved) = crate::secret_vault::resolve_for_spawn(&se.names) {
                for (k, v) in resolved {
                    cmd.env(k, v);
                }
            }
        }
    }

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let channel_slot: Arc<Mutex<Option<Channel<TermEvent>>>> = Arc::new(Mutex::new(Some(on_event)));
    let paused_ctrl: Arc<(Mutex<bool>, Condvar)> = Arc::new((Mutex::new(false), Condvar::new()));
    let scrollback: Arc<Mutex<VecDeque<u8>>> = Arc::new(Mutex::new(VecDeque::new()));
    let channel_for_reader = channel_slot.clone();
    let paused_for_reader = paused_ctrl.clone();
    let scrollback_for_reader = scrollback.clone();
    // 终端从第一个字节起就落盘：重载/翻页读磁盘历史，内存仍只保留 64 KiB 实时窗口。
    let output_spool = Arc::new(Mutex::new(crate::output_spool::OutputSpool::new_persistent()));
    let spool_for_reader = output_spool.clone();
    let coalesce = coalesce_ms.unwrap_or(0).min(50);

    let terms_for_reader = state.inner.clone();
    let id = {
        let mut inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
        let id = inner.next_id;
        inner.next_id += 1;
        inner.terms.insert(
            id,
            Term {
                output_spool,
                master: pair.master,
                writer,
                child,
                label: label.unwrap_or_default(),
                cwd: initial_cwd,
                cols,
                rows,
                meta,
                channel: channel_slot,
                paused: paused_ctrl,
                scrollback,
                sandbox: sandbox_kind.to_string(),
                sandbox_requested: use_sandbox,
            },
        );
        id
    };

    if let Ok(ch_guard) = channel_for_reader.lock() {
        if let Some(ch) = ch_guard.as_ref() {
            let _ = ch.send(TermEvent::Sandbox {
                sandbox: sandbox_kind.to_string(),
                requested: use_sandbox,
                sandbox_broken: false,
            });
        }
    }

    // Pump shell output to the frontend on a dedicated thread.
    //
    // Two concerns handled here:
    //  1) UTF-8 across read boundaries — a multibyte char (e.g. a 3-byte Chinese
    //     character) can be split between two PTY reads. Decoding each read on its
    //     own with `from_utf8_lossy` turns the split char into a `�` (the garbled-
    //     Chinese bug). So we keep a `carry` of the trailing incomplete bytes and
    //     only decode the complete UTF-8 prefix, carrying the tail to the next read.
    //  2) Flooding — a noisy command (build logs, `yes`, big cat) otherwise fires
    //     hundreds of events/sec, each a `term.write` on the main thread. We coalesce
    //     during a burst, but cap each batch modestly so a single huge `term.write`
    //     can't freeze xterm's parser (the old 256 KB cap caused visible stalls).
    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut carry: Vec<u8> = Vec::new();
        let mut pending = String::new();
        let mut read_failure: Option<String> = None;
        const MAX_BATCH: usize = 48 * 1024;
        let emit_event = |ev: TermEvent| -> bool {
            let guard = channel_for_reader.lock().ok();
            if let Some(Some(ch)) = guard.as_ref().map(|g| g.as_ref()) {
                ch.send(ev).is_ok()
            } else {
                true
            }
        };
        loop {
            {
                let (lock, cvar) = &*paused_for_reader;
                if let Ok(mut p) = lock.lock() {
                    while *p {
                        p = match cvar.wait(p) {
                            Ok(g) => g,
                            Err(_) => break,
                        };
                    }
                }
            }
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    spool_pty_output(&spool_for_reader, &channel_for_reader, &buf[..n]);
                    if let Ok(mut sb) = scrollback_for_reader.lock() {
                        sb.extend(&buf[..n]);
                        while sb.len() > MAX_SCROLLBACK_BYTES {
                            sb.pop_front();
                        }
                    }
                    carry.extend_from_slice(&buf[..n]);
                    loop {
                        match std::str::from_utf8(&carry) {
                            Ok(s) => {
                                pending.push_str(s);
                                carry.clear();
                                break;
                            }
                            Err(e) => {
                                let good = e.valid_up_to();
                                if good > 0 {
                                    pending.push_str(&String::from_utf8_lossy(&carry[..good]));
                                }
                                match e.error_len() {
                                    None => {
                                        carry.drain(..good);
                                        break;
                                    }
                                    Some(bad) => {
                                        pending.push('\u{FFFD}');
                                        carry.drain(..good + bad);
                                    }
                                }
                            }
                        }
                    }
                    let bursting = n == buf.len();
                    if (!bursting || pending.len() >= MAX_BATCH) && !pending.is_empty() {
                        if coalesce > 0 && !bursting && pending.len() < 4096 {
                            std::thread::sleep(std::time::Duration::from_millis(coalesce));
                        }
                        if !emit_event(TermEvent::Data {
                            data: std::mem::take(&mut pending),
                        }) {
                            if let Ok(mut g) = channel_for_reader.lock() {
                                *g = None;
                            }
                        }
                    }
                }
                Err(error) => { read_failure = Some(error.to_string()); break; }
            }
        }
        if !pending.is_empty() {
            let _ = emit_event(TermEvent::Data { data: pending });
        }
        if !carry.is_empty() {
            let _ = emit_event(TermEvent::Data {
                data: String::from_utf8_lossy(&carry).into_owned(),
            });
        }
        let (code, signal) = take_exit_status(&terms_for_reader, id);
        let reason = if read_failure.is_some() { "read_error" } else { "eof" };
        let _ = emit_event(TermEvent::Exit {
            code,
            signal,
            reason: reason.to_string(),
            error: read_failure,
        });
    });

    Ok(id)
}

/// Forward keystrokes (or pasted text) to the shell.
#[tauri::command(async)]
pub fn term_write(state: State<TerminalState>, id: u32, data: String) -> Result<(), String> {
    let mut inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
    let term = inner.terms.get_mut(&id).ok_or("no such terminal")?;
    term.writer
        .write_all(data.as_bytes())
        .map_err(|e| e.to_string())?;
    term.writer.flush().map_err(|e| e.to_string())
}

/// Resize the PTY so the shell wraps output at the right width.
#[tauri::command(async)]
pub fn term_resize(
    state: State<TerminalState>,
    id: u32,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let mut inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
    let term = inner.terms.get_mut(&id).ok_or("no such terminal")?;
    term.cols = cols.max(1);
    term.rows = rows.max(1);
    term.master
        .resize(PtySize {
            rows: term.rows,
            cols: term.cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())
}

/// Kill the shell and drop the session.
#[tauri::command(async)]
pub fn term_close(state: State<TerminalState>, id: u32) -> Result<(), String> {
    let removed = {
        let mut inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
        inner.terms.remove(&id)
    };
    if let Some(mut term) = removed {
        let (lock, cvar) = &*term.paused;
        if let Ok(mut p) = lock.lock() {
            *p = false;
            cvar.notify_all();
        }
        let _ = term.child.kill();
        drop(term);
    }
    Ok(())
}

/// List live PTY sessions that can be adopted after a webview reload.
#[tauri::command(async)]
pub fn term_adopt(state: State<TerminalState>) -> Vec<AdoptedTerm> {
    let mut out: Vec<AdoptedTerm> = match state.inner.lock() {
        Ok(inner) => inner
            .terms
            .iter()
            .map(|(id, t)| AdoptedTerm {
                id: *id,
                label: t.label.clone(),
                cwd: query_process_cwd(t.child.process_id()).unwrap_or_else(|| t.cwd.clone()),
                cols: t.cols,
                rows: t.rows,
                meta: t.meta.clone(),
            })
            .collect(),
        Err(_) => Vec::new(),
    };
    out.sort_by_key(|t| t.id);
    out
}

/// Rebind an event channel to an existing live terminal session and replay recent scrollback.
#[tauri::command(async)]
pub fn term_attach(
    state: State<TerminalState>,
    id: u32,
    on_event: Channel<TermEvent>,
) -> Result<(), String> {
    // 非持久化 spool 越过阈值落盘时，重连把路径和字节数交给终端；持久化终端从首字节起
    // 就常驻磁盘，路径改由 `term_output_spool` 和 `term_history_page` 按需返回，避免每次重载刷噪声。
    let spool_note = {
        let inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
        let term = inner.terms.get(&id).ok_or("no such terminal")?;
        let spool = term.output_spool.lock().map_err(|_| "output spool poisoned")?;
        if spool.is_persistent() {
            None
        } else {
            spool.path.as_ref().map(|path| terminal_spool_note(&path.display().to_string(), spool.total_bytes()))
        }
    };
    if let Some(note) = spool_note {
        let _ = on_event.send(TermEvent::Data { data: format!("\r\n{note}\r\n") });
    }
    let (channel_slot, paused_ctrl, scrollback, sandbox, sandbox_requested) = {
        let inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
        let term = inner.terms.get(&id).ok_or("no such terminal")?;
        (
            term.channel.clone(),
            term.paused.clone(),
            term.scrollback.clone(),
            term.sandbox.clone(),
            term.sandbox_requested,
        )
    };
    let replay = {
        let sb = scrollback.lock().map_err(|_| "scrollback poisoned")?;
        if sb.is_empty() {
            None
        } else {
            let bytes: Vec<u8> = sb.iter().copied().collect();
            Some(String::from_utf8_lossy(&bytes).into_owned())
        }
    };
    {
        let mut ch = channel_slot.lock().map_err(|_| "channel lock poisoned")?;
        *ch = Some(on_event.clone());
    }
    let _ = on_event.send(TermEvent::Sandbox {
        sandbox,
        requested: sandbox_requested,
        sandbox_broken: false,
    });
    if let Some(data) = replay {
        let _ = on_event.send(TermEvent::Data { data });
    }
    let (lock, cvar) = &*paused_ctrl;
    if let Ok(mut p) = lock.lock() {
        *p = false;
        cvar.notify_all();
    }
    Ok(())
}

/// Pause or resume reading from a PTY (backpressure flow control).
#[tauri::command(async)]
pub fn term_flow(state: State<TerminalState>, id: u32, paused: bool) -> Result<(), String> {
    let paused_ctrl = {
        let inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
        let term = inner.terms.get(&id).ok_or("no such terminal")?;
        term.paused.clone()
    };
    let (lock, cvar) = &*paused_ctrl;
    let mut p = lock.lock().map_err(|_| "flow lock poisoned")?;
    *p = paused;
    if !paused {
        cvar.notify_all();
    }
    Ok(())
}

/// Update label and metadata of a live terminal session.
#[tauri::command(async)]
pub fn term_retag(
    state: State<TerminalState>,
    id: u32,
    label: String,
    meta: Option<String>,
) -> Result<(), String> {
    let mut inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
    let term = inner.terms.get_mut(&id).ok_or("no such terminal")?;
    term.label = label;
    term.meta = meta;
    Ok(())
}

/// Take and clear saved terminal revival entries (used on cold start when no live PTYs exist).
#[tauri::command(async)]
pub fn term_revive_take(state: State<TerminalState>) -> Vec<ReviveTerm> {
    if let Ok(mut inner) = state.inner.lock() {
        if !inner.revive.is_empty() {
            return std::mem::take(&mut inner.revive);
        }
    }
    Vec::new()
}

/// Return live working directory for a terminal session.
#[tauri::command(async)]
pub fn term_cwd(state: State<TerminalState>, id: u32) -> Result<Option<String>, String> {
    let (pid, fallback) = {
        let inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
        let term = inner.terms.get(&id).ok_or("no such terminal")?;
        (term.child.process_id(), term.cwd.clone())
    };
    if let Some(live) = query_process_cwd(pid) {
        return Ok(Some(live));
    }
    Ok(if fallback.is_empty() { None } else { Some(fallback) })
}

fn query_process_cwd(pid: Option<u32>) -> Option<String> {
    let pid = pid?;
    #[cfg(target_os = "linux")]
    {
        std::fs::read_link(format!("/proc/{pid}/cwd"))
            .ok()
            .map(|p| p.to_string_lossy().into_owned())
    }
    #[cfg(target_os = "macos")]
    {
        let out = crate::process_util::command("lsof")
            .args(["-a", "-d", "cwd", "-Fn", "-p", &pid.to_string()])
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .find_map(|l| l.strip_prefix('n'))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = pid;
        None
    }
}

/// Alias / foreground-active terminal IDs (same PTY foreground pgrp signal as `term_running_ids`).
#[tauri::command(async)]
pub fn term_foreground_ids(state: State<TerminalState>) -> Option<Vec<u32>> {
    term_running_ids(state)
}

/// Spawn an arbitrary program + argv in a managed PTY (used by `ssh_open`).
pub(crate) fn spawn_custom_pty(
    state: &TerminalState,
    program: &str,
    args: &[String],
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    label: Option<String>,
    meta: Option<String>,
    on_event: Channel<TermEvent>,
) -> Result<u32, String> {
    let cwd = cwd.map(|path| validated_command_cwd(&path).map(|resolved| resolved.to_string_lossy().into_owned())).transpose()?;
    let pty_system = native_pty_system();
    let cols = cols.max(1);
    let rows = rows.max(1);
    let pair = pty_system
        .openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| e.to_string())?;

    let mut cmd = CommandBuilder::new(program);
    for a in args {
        cmd.arg(a);
    }
    let initial_cwd = cwd.clone().unwrap_or_default();
    if let Some(dir) = cwd.filter(|d| !d.is_empty()) {
        cmd.cwd(&dir);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("PATH", crate::process_util::augmented_path(None));
    for (k, v) in crate::process_util::utf8_locale_env() {
        cmd.env(k, v);
    }

    let child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

    let channel_slot: Arc<Mutex<Option<Channel<TermEvent>>>> = Arc::new(Mutex::new(Some(on_event)));
    let paused_ctrl: Arc<(Mutex<bool>, Condvar)> = Arc::new((Mutex::new(false), Condvar::new()));
    let scrollback: Arc<Mutex<VecDeque<u8>>> = Arc::new(Mutex::new(VecDeque::new()));
    let channel_for_reader = channel_slot.clone();
    let paused_for_reader = paused_ctrl.clone();
    let scrollback_for_reader = scrollback.clone();
    let output_spool = Arc::new(Mutex::new(crate::output_spool::OutputSpool::new_persistent()));
    let spool_for_reader = output_spool.clone();
    let terms_for_reader = state.inner.clone();

    let id = {
        let mut inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
        let id = inner.next_id;
        inner.next_id += 1;
        inner.terms.insert(
            id,
            Term {
                output_spool,
                master: pair.master,
                writer,
                child,
                label: label.unwrap_or_default(),
                cwd: initial_cwd,
                cols,
                rows,
                meta,
                channel: channel_slot,
                paused: paused_ctrl,
                scrollback,
                sandbox: "none".to_string(),
                sandbox_requested: false,
            },
        );
        id
    };

    if let Ok(ch_guard) = channel_for_reader.lock() {
        if let Some(ch) = ch_guard.as_ref() {
            let _ = ch.send(TermEvent::Sandbox {
                sandbox: "none".to_string(),
                requested: false,
                sandbox_broken: false,
            });
        }
    }

    std::thread::spawn(move || {
        let mut buf = [0u8; 8192];
        let mut carry: Vec<u8> = Vec::new();
        let mut read_failure: Option<String> = None;
        let emit_event = |ev: TermEvent| -> bool {
            let guard = channel_for_reader.lock().ok();
            if let Some(Some(ch)) = guard.as_ref().map(|g| g.as_ref()) {
                ch.send(ev).is_ok()
            } else {
                true
            }
        };
        loop {
            {
                let (lock, cvar) = &*paused_for_reader;
                if let Ok(mut p) = lock.lock() {
                    while *p {
                        p = match cvar.wait(p) {
                            Ok(g) => g,
                            Err(_) => break,
                        };
                    }
                }
            }
            match reader.read(&mut buf) {
                Ok(0) => break,
                Err(error) => { read_failure = Some(error.to_string()); break; }
                Ok(n) => {
                    spool_pty_output(&spool_for_reader, &channel_for_reader, &buf[..n]);
                    if let Ok(mut sb) = scrollback_for_reader.lock() {
                        sb.extend(&buf[..n]);
                        while sb.len() > MAX_SCROLLBACK_BYTES {
                            sb.pop_front();
                        }
                    }
                    carry.extend_from_slice(&buf[..n]);
                    let mut out = String::new();
                    loop {
                        match std::str::from_utf8(&carry) {
                            Ok(s) => {
                                out.push_str(s);
                                carry.clear();
                                break;
                            }
                            Err(e) => {
                                let good = e.valid_up_to();
                                if good > 0 {
                                    out.push_str(&String::from_utf8_lossy(&carry[..good]));
                                }
                                match e.error_len() {
                                    None => {
                                        carry.drain(..good);
                                        break;
                                    }
                                    Some(bad) => {
                                        out.push('\u{FFFD}');
                                        carry.drain(..good + bad);
                                    }
                                }
                            }
                        }
                    }
                    if !out.is_empty() && !emit_event(TermEvent::Data { data: out }) {
                        if let Ok(mut g) = channel_for_reader.lock() {
                            *g = None;
                        }
                    }
                }
            }
        }
        if !carry.is_empty() {
            let _ = emit_event(TermEvent::Data {
                data: String::from_utf8_lossy(&carry).into_owned(),
            });
        }
        let (code, signal) = take_exit_status(&terms_for_reader, id);
        let reason = if read_failure.is_some() { "read_error" } else { "eof" };
        let _ = emit_event(TermEvent::Exit {
            code,
            signal,
            reason: reason.to_string(),
            error: read_failure,
        });
    });

    Ok(id)
}

/// Write raw bytes directly into a live PTY without passing through frontend JS (used by `ssh_secret_type`).
pub(crate) fn write_bytes_direct(state: &TerminalState, id: u32, bytes: &[u8]) -> Result<(), String> {
    let mut inner = state.inner.lock().map_err(|_| "terminal state poisoned")?;
    let term = inner.terms.get_mut(&id).ok_or("no such terminal")?;
    term.writer.write_all(bytes).map_err(|e| e.to_string())?;
    term.writer.flush().map_err(|e| e.to_string())
}

/// List every executable found on the user's `$PATH` (deduped, sorted).
/// Powers terminal autosuggestions so completion covers all installed tools,
/// not just a hand-written list. Uses augmented PATH to find tools installed
/// in ~/.local/bin, ~/.cargo/bin, etc. even from a Finder-launched app.
/// 哪些终端里**真的有命令在跑**（返回终端 id 列表）。
///
/// 标签页上那个 `▶` 只是"这个终端是智能体开的"，是**出身**不是**状态**：任务早就跑完了
/// 它还在，用户根本分不出哪个还在动。真状态得问 PTY。
///
/// Unix 上判据很直接：PTY 的前台进程组 != shell 自己的 pid，就说明 shell 让出了前台、
/// 有别的进程在跑。这个信号对谁敲的命令一视同仁——智能体派的任务和用户自己敲的 npm run
/// dev 都算，也不需要往用户命令里塞探针。dev server 这种"没有输出但确实在跑"的进程也能
/// 正确识别，靠输出活跃度猜是猜不出来的。
///
/// 一次返回全部，而不是一个终端一次调用：这是要按秒轮询的，N 次 IPC 没必要。
/// Windows 上 ConPTY 没有前台进程组这个概念，portable-pty 也就不提供
/// `process_group_leader`，所以这里**返回 None**。
///
/// 返回类型是 `Option<Vec<u32>>` 而不是 `Vec<u32>`，因为「拿不到这个信号」和「一条命令
/// 都没在跑」绝不能是同一个值。前端拿这份清单判「命令结束了没有」：空表的含义是
/// "全都结束了"，于是旧的 `Vec::new()` 让 Windows 上**每一条命令**在宽限期一过就被判
/// 已结束——健康的 dev server 起来 1.9 秒后就被当成结束，终端复用那条随即"原地重跑"
/// 往同一个 PTY 里再写一条命令。锁拿不到时同理，那不是"没有命令在跑"。
#[cfg(windows)]
#[tauri::command(async)]
pub fn term_running_ids(_state: State<TerminalState>) -> Option<Vec<u32>> {
    None
}

#[cfg(not(windows))]
#[tauri::command(async)]
pub fn term_running_ids(state: State<TerminalState>) -> Option<Vec<u32>> {
    let Ok(inner) = state.inner.lock() else {
        return None;
    };
    Some(
        inner
            .terms
            .iter()
            .filter_map(|(id, term)| {
                let shell = term.child.process_id()?;
                let fg = term.master.process_group_leader()?;
                // fg <= 0 表示拿不到（PTY 已经没有前台进程组），按"没在跑"处理。
                if fg > 0 && fg as u32 != shell {
                    Some(*id)
                } else {
                    None
                }
            })
            .collect(),
    )
}

/// 去掉 Windows 可执行扩展名之后的裸名（非 Windows 上恒为空）。
///
/// **不带 cfg**，两个平台都编译、都测得到：这段逻辑只在 Windows 上生效，而 Windows
/// 上跑不了这套测试——上一次同类改动就是因为整段被 cfg 挡住而没人验证过。
fn strip_windows_exec_ext(name: &str) -> Vec<String> {
    if !cfg!(windows) {
        return Vec::new();
    }
    windows_bare_names(name)
}

/// 纯逻辑：`npm.cmd` → `npm`。只认可执行扩展名，`README.md` 这种不动。
fn windows_bare_names(name: &str) -> Vec<String> {
    const EXEC_EXTS: &[&str] = &["exe", "cmd", "bat", "com", "ps1"];
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return Vec::new();
    };
    if stem.is_empty() || !EXEC_EXTS.iter().any(|e| ext.eq_ignore_ascii_case(e)) {
        return Vec::new();
    }
    vec![stem.to_string()]
}

#[tauri::command(async)]
pub fn term_list_commands() -> Vec<String> {
    use std::collections::BTreeSet;
    let mut set: BTreeSet<String> = BTreeSet::new();
    let path_str = crate::process_util::augmented_path(None);
    let sep = if cfg!(windows) { ';' } else { ':' };
    for dir_str in path_str.split(sep) {
        let dir = std::path::PathBuf::from(dir_str);
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                if let Ok(ft) = entry.file_type() {
                    if ft.is_dir() {
                        continue;
                    }
                }
                let name = match entry.file_name().into_string() {
                    Ok(n) => n,
                    Err(_) => continue,
                };
                if name.starts_with('.') {
                    continue;
                }
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    if let Ok(meta) = entry.metadata() {
                        if meta.permissions().mode() & 0o111 == 0 {
                            continue;
                        }
                    }
                }
                for stripped in strip_windows_exec_ext(&name) {
                    set.insert(stripped);
                }
                set.insert(name);
            }
        }
    }
    set.into_iter().collect()
}

/// Read the user's shell history (zsh or bash), returning recent commands
/// most-recent-first and deduped. Powers history-aware autosuggestions.
#[tauri::command(async)]
pub fn term_history() -> Vec<String> {
    let home = match std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        Some(h) => std::path::PathBuf::from(h),
        None => return Vec::new(),
    };
    let mut raw: Vec<String> = Vec::new();
    // Unix: zsh/bash history; Windows: PowerShell PSReadLine history
    #[cfg(windows)]
    let history_paths: Vec<std::path::PathBuf> = {
        let appdata = std::env::var("APPDATA").unwrap_or_default();
        if appdata.is_empty() {
            vec![]
        } else {
            vec![std::path::PathBuf::from(&appdata)
                .join("Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt")]
        }
    };
    #[cfg(not(windows))]
    let history_paths: Vec<std::path::PathBuf> = [".zsh_history", ".bash_history"]
        .iter()
        .map(|n| home.join(n))
        .collect();
    for path in &history_paths {
        if let Ok(bytes) = std::fs::read(path) {
            let text = String::from_utf8_lossy(&bytes);
            for line in text.lines() {
                let line = line.trim();
                if line.is_empty() {
                    continue;
                }
                // zsh extended history format: ": <ts>:<dur>;<cmd>"
                let cmd = if line.starts_with(':') {
                    line.find(';').map(|i| &line[i + 1..]).unwrap_or(line)
                } else {
                    line
                };
                let cmd = cmd.trim();
                if !cmd.is_empty() && cmd.len() <= 256 {
                    raw.push(cmd.to_string());
                }
            }
            if !raw.is_empty() {
                break;
            }
        }
    }
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for cmd in raw.into_iter().rev() {
        if seen.insert(cmd.clone()) {
            out.push(cmd);
        }
        if out.len() >= 600 {
            break;
        }
    }
    out
}

fn build_pty_command(
    plan: &crate::shell_env::ShellPlan,
    cwd: Option<&str>,
    use_sandbox: bool,
) -> (CommandBuilder, &'static str) {
    #[cfg(not(windows))]
    if use_sandbox {
        let ws = cwd
            .filter(|d| !d.is_empty() && std::path::Path::new(d).is_dir())
            .map(std::path::PathBuf::from)
            .unwrap_or_else(std::env::temp_dir);
        let interactive_refs: Vec<&str> = plan.interactive.iter().map(String::as_str).collect();
        if let Some(sb) = crate::sandbox::wrap_interactive(
            &plan.program,
            &interactive_refs,
            &ws,
            &[],
            &crate::sandbox::SandboxOptions::default(),
        ) {
            let mut cmd = CommandBuilder::new(&sb.program);
            for a in &sb.args {
                cmd.arg(a);
            }
            return (cmd, sb.kind);
        }
    }
    let _ = use_sandbox;
    let mut cmd = CommandBuilder::new(plan.program.clone());
    for a in &plan.interactive {
        cmd.arg(a);
    }
    (cmd, "none")
}

#[cfg(test)]
mod windows_command_tests {
    /// Windows 上目录项带扩展名，而所有调用方查的都是裸名：`checkToolForLanguage`
    /// 用 `cmds.includes("rust-analyzer")` 判断装没装，于是不管装没装都弹
    /// 「缺少 X 语言服务器」；终端补全同理，敲 `np` 补不出 npm。
    /// 这段只在 Windows 生效但**不带 cfg**，所以 macOS 上照样测得到。
    #[test]
    fn windows_exec_names_also_appear_bare() {
        assert_eq!(super::windows_bare_names("rust-analyzer.exe"), vec!["rust-analyzer"]);
        assert_eq!(super::windows_bare_names("pyright-langserver.cmd"), vec!["pyright-langserver"]);
        assert_eq!(super::windows_bare_names("NPM.CMD"), vec!["NPM"]);
        // 非可执行扩展名不动，免得把 README.md 也塞成一条"命令"
        assert!(super::windows_bare_names("README.md").is_empty());
        assert!(super::windows_bare_names("gopls").is_empty());
    }
}

#[cfg(test)]
mod tests {
    use super::TermEvent;

    /// cmd 兜底时 `/K` 只许出现一次。
    ///
    /// `interactive` 对 cmd 就是 `["/K"]`，而下面那段 UTF-8 处理原来又补了一个，
    /// argv 变成 `[cmd.exe, "/K", "/K", "chcp 65001>nul"]` —— 第二个 /K 被当成命令名，
    /// 终端一开就顶一句「'/K' 不是内部或外部命令」，而 **chcp 从来没执行过**：
    /// 代码页停在 936，这个终端却按严格 UTF-8 解码，直写 UTF-8 字节的程序就是乱码。
    /// 只影响没装 Git for Windows 的机器（那时才走 cmd 兜底）。
    #[test]
    fn cmd_terminal_gets_exactly_one_slash_k() {
        // 断言源码形状：真正构造 argv 要起一个 PTY，测试里跑不了。
        // 切掉 #[cfg(test)] 再断言——needle 就写在这个测试自己的源码里。
        let full = include_str!("terminal.rs");
        let src = &full[..full.find("#[cfg(test)]\nmod tests").unwrap_or(full.len())];
        let win = src
            .find("#[cfg(windows)]")
            .map(|i| &src[i..])
            .unwrap_or(src);
        let head = &win[..win.len().min(2000)];
        assert!(
            !head.contains("cmd.arg(\"/K\");"),
            "UTF-8 那段又补了一次 /K —— interactive 循环已经加过，重复会让 chcp 变成命令名"
        );
        assert!(
            head.contains("cmd.arg(\"chcp 65001>nul\");"),
            "chcp 那句没了 —— 代码页会停在 936，而这个终端按严格 UTF-8 解码"
        );
    }

    /// 「没拿到退出码」和「退出码 0」必须是两个不同的值。旧事件只有 `kind: exit`，
    /// 前端拿不到退出码，只能把任何结束都显示成绿色；这条钉住新字段。
    #[test]
    fn exit_event_reports_code_signal_and_read_failure_without_faking_zero() {
        let unknown = serde_json::to_value(TermEvent::Exit {
            code: None,
            signal: None,
            reason: "read_error".into(),
            error: Some("pty read failed".into()),
        })
        .unwrap();
        assert_eq!(unknown["kind"], "exit");
        assert!(unknown["code"].is_null(), "未知退出码不能伪装成 0: {unknown}");
        assert_eq!(unknown["reason"], "read_error");
        assert_eq!(unknown["error"], "pty read failed");

        let ok = serde_json::to_value(TermEvent::Exit {
            code: Some(0),
            signal: None,
            reason: "eof".into(),
            error: None,
        })
        .unwrap();
        assert_eq!(ok["code"], 0);
        assert!(ok["error"].is_null());
    }

    /// 新 IPC 必须真的注册进 `generate_handler!`，否则前端 invoke 只会拿到
    /// 「Command term_history_page not found」——函数写得再对也没人到达。
    #[test]
    fn terminal_history_page_command_is_registered_in_the_app_handler() {
        let source = include_str!("lib.rs");
        let comments = regex::Regex::new(r"(?s)/\*.*?\*/|//[^\n]*").unwrap();
        let code = comments.replace_all(source, "");
        let handler = code.split(".invoke_handler(tauri::generate_handler![").nth(1).unwrap()
            .split("])").next().unwrap();
        for command in ["term_history_page", "term_output_spool", "term_attach"] {
            assert!(
                handler.contains(&format!("terminal::{command},")),
                "missing command: {command}"
            );
        }
    }

    #[test]
    fn agent_pty_uses_sandbox_profile_when_enabled() {
        let plan = crate::shell_env::ShellPlan {
            program: "/bin/sh".to_string(),
            oneshot: vec!["-lc".to_string()],
            interactive: vec!["-i".to_string()],
            kind: "posix".to_string(),
            label: "sh".to_string(),
        };
        let ws = std::env::temp_dir();
        let ws_str = ws.to_string_lossy().to_string();
        let (confined, confined_kind) = super::build_pty_command(&plan, Some(&ws_str), true);
        let (unconfined, unconfined_kind) = super::build_pty_command(&plan, Some(&ws_str), false);
        assert_eq!(unconfined_kind, "none");
        if crate::sandbox::available() {
            assert_ne!(confined_kind, "none");
            assert_ne!(confined.get_argv()[0], unconfined.get_argv()[0]);
        } else {
            assert_eq!(confined_kind, "none");
        }
    }

    #[test]
    fn build_pty_command_reports_none_when_workspace_dir_is_missing() {
        let plan = crate::shell_env::ShellPlan {
            program: "/bin/sh".to_string(),
            oneshot: vec!["-lc".to_string()],
            interactive: vec!["-i".to_string()],
            kind: "posix".to_string(),
            label: "sh".to_string(),
        };
        let missing = std::env::temp_dir().join(format!("ol-missing-pty-ws-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&missing);
        // When `cwd` does not exist, `build_pty_command` falls back to temp_dir for sandbox,
        // while `wrap_interactive` with a missing dir directly returns None -> "none".
        assert!(crate::sandbox::wrap_interactive(
            &plan.program,
            &["-i"],
            &missing,
            &[],
            &crate::sandbox::SandboxOptions::default(),
        ).is_none());
        let (_cmd, kind) = super::build_pty_command(&plan, Some(&missing.to_string_lossy()), false);
        assert_eq!(kind, "none");
    }
}
