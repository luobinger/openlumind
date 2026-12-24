//! OS-level confinement for agent-run shell commands.
//!
//! The workspace boundary in `files.rs` only guards the STRUCTURED file tools
//! (`write_file`, `delete_path`, …). Command execution — `task_run_capture` and the PTY —
//! never consulted it, so `run_cmd("echo … >> ~/.zshrc")` was completely unbounded while
//! `write_file("~/.zshrc")` was correctly refused. A lock on the front door of a building
//! whose side door is the shell.
//!
//! This module closes that by asking the OS to enforce the same boundary on the command and
//! every process it spawns:
//!
//!   * macOS  — Seatbelt (`sandbox-exec`) with a generated SBPL profile.
//!   * Linux  — bubblewrap (`bwrap`) with a read-only root and read-write binds.
//!
//! # What it does and does not do
//!
//! This is **write confinement**, deliberately, not a full jail:
//!
//!   * WRITES are denied everywhere except the workspace (or its explicit `write_scope`
//!     subdirectories), temp dirs, and a curated set of package-manager caches. That is what
//!     stops persistence — shell rc files, LaunchAgents, ssh `authorized_keys`, another repo's
//!     git hooks — and destructive writes outside the project.
//!   * READS stay open. Confining them breaks git-over-ssh (`~/.ssh`), toolchains, and
//!     compilers in ways that would get the sandbox switched off, which is strictly worse
//!     than a narrower sandbox that stays on.
//!   * On Linux, mandatory capture checks pre-existing project hard links before launch.
//!     Shared caches, temporary directories outside the project and concurrent namespace
//!     changes are not covered by this check. Other launch paths do not enforce it.
//!   * NETWORK stays open. Egress filtering needs a proxy with a domain allowlist; that is a
//!     separate piece of work and is the natural follow-on, because without it a sandboxed
//!     command can still exfiltrate anything it can read.
//!
//! So: this stops an injected command from *persisting* or *destroying*. It does not yet stop
//! one from *reading* a secret and *sending* it somewhere. Both remaining halves are the
//! network layer's job.
//!
//! # Failure posture
//!
//! `wrap` / `wrap_with_options` / `wrap_interactive` retain their historical `Option` return for
//! callers that explicitly allow an unconfined fallback. Mandatory agent command capture uses
//! [`wrap_with_options_verified`]: it validates the exact policy, runs a harmless probe through
//! the same launcher and profile, and returns an error on any failure so the caller can refuse
//! before starting the user's command.

use std::path::{Path, PathBuf};

#[cfg(any(target_os = "linux", all(test, unix)))]
mod project_links;

/// A command rewritten to run under OS confinement.
#[derive(Debug, Clone)]
pub struct SandboxPlan {
    /// The sandbox launcher to exec (`sandbox-exec` / `bwrap`).
    pub program: String,
    /// Its arguments, ending with the shell + command to run inside.
    pub args: Vec<String>,
    /// Which mechanism this plan uses — surfaced to the UI so "sandboxed" is never a guess.
    pub kind: &'static str,
}

/// 沙箱附加隔离策略：Lockdown 断网、Core-Zone 禁读写与工作区写入范围。
#[derive(Debug, Clone, Default)]
pub struct SandboxOptions {
    /// Lockdown 模式：禁止命令及子进程访问外部网络（fail-closed 由调用方保证）。
    pub no_network: bool,
    /// 核心区禁读写路径列表：在内核层同时拒绝 `file-read*` 与 `file-write*`。
    pub core_deny: Vec<PathBuf>,
    /// 可选的工作区相对可写目录列表。
    ///
    /// `None` 保持旧语义，整个工作区可写；`Some([])` 表示工作区内不授予任何可写目录；
    /// `Some(paths)` 时每个目录都会在构造计划前解析并校验必须位于工作区真实路径内。
    pub write_scope: Option<Vec<PathBuf>>,
}

/// Directories every sandboxed command may write to regardless of workspace, because the
/// dominant toolchains are unusable without them (`npm install` fails outright on a read-only
/// `~/.npm`). These are caches and build artifacts: poisoning one is a real but far lower
/// severity than the persistence vectors this module exists to block, and none of them is a
/// credential store or an autostart location.
const HOME_WRITABLE_RELATIVE: &[&str] = &[
    ".npm",
    ".cache",
    ".cargo",
    ".rustup/tmp",
    ".rustup/downloads",
    ".gradle",
    ".m2",
    ".pnpm-store",
    ".yarn",
    ".bun",
    ".deno",
    ".pub-cache",
    ".nuget",
    ".dotnet",
    ".gem",
    ".composer",
    ".stack",
    ".ivy2",
    ".sbt",
    "go/pkg",
    "Library/Caches",
    "Library/pnpm",
];

/// Canonicalize when possible, else fall back to the path as given. Seatbelt matches on real
/// paths, so `/tmp/x` must become `/private/tmp/x` or the rule silently never fires.
fn real(path: &Path) -> PathBuf {
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}

fn home_dir() -> Option<PathBuf> {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()
        .map(PathBuf::from)
        .filter(|p| !p.as_os_str().is_empty())
}

/// Paths that must stay read-only even though they sit INSIDE one of the writable roots above.
///
/// SBPL is last-match-wins and bubblewrap's later binds win, so these are emitted after the
/// allow block and carve holes back out of it.
///
/// Why they are needed: the comment on `HOME_WRITABLE_RELATIVE` claims "none of them is a
/// credential store or an autostart location". That was not true. `~/.cargo/bin`, `~/.bun/bin`,
/// `~/.deno/bin`, `~/.yarn/bin`, `~/.dotnet/tools` and `~/.composer/vendor/bin` are on a
/// developer's PATH — dropping a file there is the same persistence this module exists to block,
/// just one directory over from `~/.local/bin`. `~/.cargo/config.toml` is worse than a PATH
/// entry: `rustc-wrapper` / `[target.*.runner]` / `[alias]` in it are executed by the NEXT
/// `cargo build`, no PATH lookup involved. `~/.gradle/init.d/*.gradle` is run by every gradle
/// invocation. `~/.m2/settings.xml` redirects Maven to whatever repository it names.
///
/// None of these is written by the flows the writable list exists for: `npm install`,
/// `cargo build`, `gradle build` and `mvn package` touch caches, not PATH directories or the
/// config that drives them. Installing a global binary or rewriting your cargo config from
/// inside a sandboxed agent command should not be silent — run it outside the sandbox.
const HOME_DENY_RELATIVE: &[&str] = &[
    ".rustup/toolchains",
    ".gem/ruby",
    ".pyenv",
    ".nvm",
    ".ssh",
    ".aws",
    ".gnupg",
    ".cargo/bin",
    ".cargo/config.toml",
    ".cargo/config",
    ".cargo/env",
    ".bun/bin",
    ".deno/bin",
    ".yarn/bin",
    ".dotnet/tools",
    ".composer/vendor/bin",
    ".gem/bin",
    ".gradle/init.d",
    ".gradle/init.gradle",
    ".m2/settings.xml",
];

/// Whether a path is too broad to be handed to `(subpath …)` as a write root.
///
/// `/` is the one that actually happened: a caller passing `cwd = "/"` produced a profile whose
/// first rule was `(allow file-write* (subpath "/"))` — everything writable, `~/.ssh` included —
/// while the plan still reported `kind: "seatbelt"`. A sandbox that lies about confining is worse
/// than no sandbox, because the label is what the rest of the app reasons about.
///
/// This file's own `credential_and_autostart_locations_are_never_writable` test already asserted
/// `/` must never become a writable root; it just never passed `/` in as the workspace.
fn too_broad_for_write_root(p: &Path) -> bool {
    if p.parent().is_none() {
        return true; // filesystem root
    }
    if let Some(home) = home_dir() {
        if real(&home) == *p {
            return true; // the home directory itself contains every path we protect
        }
    }
    matches!(
        p.to_string_lossy().as_ref(),
        "/Users" | "/home" | "/private" | "/var" | "/opt" | "/usr" | "/etc" | "/Library"
            | "/Applications" | "/System" | "/private/var"
    )
}

fn sort_and_dedup(mut roots: Vec<PathBuf>) -> Vec<PathBuf> {
    roots.sort();
    roots.dedup();
    roots
}

/// Writable roots shared by legacy workspace-wide confinement and scoped confinement.
fn shared_writable_roots(extra: &[PathBuf]) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    roots.push(real(&std::env::temp_dir()));
    for fixed in ["/tmp", "/private/tmp", "/var/folders", "/private/var/folders"] {
        let p = PathBuf::from(fixed);
        if p.exists() {
            roots.push(real(&p));
        }
    }
    if let Some(home) = home_dir() {
        for rel in HOME_WRITABLE_RELATIVE {
            roots.push(home.join(rel));
        }
    }
    for p in extra {
        let p = real(p);
        // `extra` comes from callers too (extra workspace roots), so it needs the same guard —
        // otherwise the hole just moves one argument over.
        if !too_broad_for_write_root(&p) {
            roots.push(p);
        }
    }
    sort_and_dedup(roots)
}

/// Every directory a legacy (unscoped) sandboxed command may write to.
fn writable_roots(workspace: &Path, extra: &[PathBuf]) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    // A too-broad workspace is dropped rather than making the whole plan bail out: the command
    // still runs confined (tmp + caches writable, credentials and autostart denied) and a write
    // it genuinely needed fails visibly with EPERM. Bailing out would run it with no confinement
    // at all, which is the strictly worse of the two.
    let ws = real(workspace);
    if !too_broad_for_write_root(&ws) {
        roots.push(ws);
    }
    roots.extend(shared_writable_roots(extra));
    sort_and_dedup(roots)
}

/// Validate one host-supplied `writeScope` entry before joining it to the canonical workspace.
pub(crate) fn normalize_write_scope_entry(raw: &Path) -> Result<PathBuf, String> {
    let raw_text = raw
        .to_str()
        .ok_or_else(|| "writeScope 路径必须是 UTF-8 文本".to_string())?;
    let mut normalized = raw_text.trim().replace('\\', "/");
    if let Some(stripped) = normalized.strip_prefix("./") {
        normalized = stripped.to_string();
    }
    while normalized.ends_with('/') {
        normalized.pop();
    }
    if normalized.is_empty() {
        return Err("writeScope 不允许空路径".into());
    }
    if normalized.starts_with('/') {
        return Err(format!("writeScope 禁止绝对路径：{raw_text}"));
    }
    if normalized
        .chars()
        .any(|c| c.is_control() || matches!(c, ':' | '*' | '?'))
    {
        return Err(format!(
            "writeScope 包含非法字符或通配符：{raw_text}"
        ));
    }
    let mut relative = PathBuf::new();
    for segment in normalized.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." {
            return Err(format!(
                "writeScope 禁止路径逃逸、当前目录或空段：{raw_text}"
            ));
        }
        relative.push(segment);
    }
    if relative.as_os_str().is_empty() {
        return Err("writeScope 不允许空路径".into());
    }
    Ok(relative)
}

/// Resolve host-supplied relative directories and prove every canonical target stays inside the
/// workspace. Symlinks are resolved before the containment check, so a link inside the project
/// cannot silently widen the policy to `$HOME` or a sibling repository.
fn resolve_write_scope(workspace: &Path, raw_scope: &[PathBuf]) -> Result<Vec<PathBuf>, String> {
    let workspace = std::fs::canonicalize(workspace)
        .map_err(|e| format!("无法解析工作区真实路径：{e}"))?;
    let mut resolved = Vec::with_capacity(raw_scope.len());
    for raw in raw_scope {
        let relative = normalize_write_scope_entry(raw)?;
        let candidate = workspace.join(&relative);
        let canonical = std::fs::canonicalize(&candidate)
            .map_err(|e| format!("writeScope 目录不存在或无法解析「{}」：{e}", raw.display()))?;
        if !canonical.is_dir() {
            return Err(format!(
                "writeScope 必须是目录：「{}」不是目录",
                raw.display()
            ));
        }
        if !canonical.starts_with(&workspace) {
            return Err(format!(
                "writeScope 越出工作区：「{}」解析到「{}」，工作区为「{}」",
                raw.display(),
                canonical.display(),
                workspace.display()
            ));
        }
        if canonical == workspace {
            return Err(format!(
                "writeScope 不能通过符号链接重新放开整个工作区：「{}」",
                raw.display()
            ));
        }
        if too_broad_for_write_root(&canonical) {
            return Err(format!(
                "writeScope 目录范围过宽，拒绝启用：「{}」",
                canonical.display()
            ));
        }
        resolved.push(canonical);
    }
    resolved.sort();
    resolved.dedup();
    // If both `src` and `src/sub` are listed, the parent already grants the child.
    let all = resolved.clone();
    resolved.retain(|root| {
        !all.iter()
            .any(|parent| parent != root && root.starts_with(parent))
    });
    Ok(resolved)
}

/// Scoped confinement replaces the default workspace write root with the validated directories.
/// Temp/cache/extra roots remain for toolchains; the caller separately carves the workspace root
/// back out when one of those broader roots happens to contain it.
fn writable_roots_with_scope(extra: &[PathBuf], write_scope: &[PathBuf]) -> Vec<PathBuf> {
    let mut roots = shared_writable_roots(extra);
    roots.extend(write_scope.iter().cloned());
    sort_and_dedup(roots)
}

/// Paths carved back out of the writable set (see `HOME_DENY_RELATIVE`).
fn readonly_holes() -> Vec<PathBuf> {
    let Some(home) = home_dir() else { return Vec::new() };
    HOME_DENY_RELATIVE.iter().map(|rel| home.join(rel)).collect()
}

fn readonly_mounts(writable: &[PathBuf]) -> Vec<PathBuf> {
    let mut mounts = Vec::new();
    for hole in readonly_holes() {
        let mut target = real(&hole);
        if !target.exists() && !writable.iter().any(|root| target.starts_with(root)) { continue; }
        while !target.exists() {
            if !target.pop() { break; }
        }
        if target.exists() { mounts.push(target); }
    }
    mounts.sort();
    mounts.dedup();
    mounts
}

/// Escape a path for an SBPL string literal.
fn escape_sbpl(path: &Path) -> String {
    path.to_string_lossy()
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
}

/// Build the Seatbelt profile.
///
/// SBPL is last-match-wins, so the order is: allow everything, then deny all writes, then
/// re-allow the specific write targets. Starting from `(allow default)` keeps this a WRITE
/// confinement — process exec, mach lookups, signals and reads all stay untouched, which is
/// what lets real toolchains run inside it.
fn seatbelt_profile(writable: &[PathBuf]) -> String {
    seatbelt_profile_with_options(writable, &SandboxOptions::default())
}

fn seatbelt_profile_with_options(writable: &[PathBuf], opts: &SandboxOptions) -> String {
    seatbelt_profile_for_policy(writable, None, &[], opts)
}

fn seatbelt_profile_for_policy(
    writable: &[PathBuf],
    carve_workspace: Option<&Path>,
    write_scope: &[PathBuf],
    opts: &SandboxOptions,
) -> String {
    let mut profile = String::from("(version 1)\n(allow default)\n(deny file-write*)\n(allow file-write*\n");
    for root in writable {
        profile.push_str(&format!("  (subpath \"{}\")\n", escape_sbpl(root)));
    }
    // Character devices a shell pipeline needs. `/dev/fd` is a subpath because redirections
    // materialise numbered entries under it.
    profile.push_str("  (subpath \"/dev/fd\")\n");
    for dev in [
        "/dev/null",
        "/dev/zero",
        "/dev/random",
        "/dev/urandom",
        "/dev/stdin",
        "/dev/stdout",
        "/dev/stderr",
        "/dev/tty",
        "/dev/dtracehelper",
    ] {
        profile.push_str(&format!("  (literal \"{dev}\")\n"));
    }
    profile.push_str(")\n");
    // ioctl/write on ttys and other char devices, without granting node creation under /dev.
    profile.push_str("(allow file-write-data (subpath \"/dev\"))\n");
    // A shared writable root such as `/tmp` or a cache directory can contain the workspace. In
    // scoped mode, carve the whole workspace back out first and then re-allow only the validated
    // subdirectories. SBPL is last-match-wins, so this block must precede the readonly holes.
    if let Some(workspace) = carve_workspace {
        profile.push_str("(deny file-write*\n");
        profile.push_str(&format!(
            "  (subpath \"{}\")\n",
            escape_sbpl(workspace)
        ));
        profile.push_str(")\n");
        if !write_scope.is_empty() {
            profile.push_str("(allow file-write*\n");
            for root in write_scope {
                profile.push_str(&format!("  (subpath \"{}\")\n", escape_sbpl(root)));
            }
            profile.push_str(")\n");
        }
    }
    // …then carve the PATH directories and auto-executed configs back out. Last match wins, so
    // this must come after every allow above — including the `/dev` one, or a future writable
    // root added below this line would silently re-open the hole.
    let holes = readonly_holes();
    if !holes.is_empty() {
        profile.push_str("(deny file-write*\n");
        for hole in &holes {
            let p = escape_sbpl(hole);
            // Both forms: `subpath` covers the directory entries (~/.cargo/bin/…), `literal`
            // covers the single-file ones (~/.cargo/config.toml) and the creation of a
            // directory entry at exactly that name. Emitting both means the list does not
            // have to know which of the two each path is.
            profile.push_str(&format!("  (subpath \"{p}\")\n  (literal \"{p}\")\n"));
        }
        profile.push_str(")\n");
    }
    // Lockdown 断网：拒绝所有外网出站/入站，仅保留本机回环与 Unix socket 以防本地工具链崩坏。
    if opts.no_network {
        profile.push_str("(deny network*)\n");
        profile.push_str("(allow network-outbound (remote ip \"localhost:*\") (remote unix-socket))\n");
        profile.push_str("(allow network-inbound (local ip \"localhost:*\"))\n");
        profile.push_str("(allow network-bind (local ip \"localhost:*\"))\n");
        profile.push_str("(allow system-socket)\n");
    }
    // Core-Zone 内核级禁读写：放在 profile 最末尾（last-match-wins），连同工作区内的核心区路径一并封死。
    if !opts.core_deny.is_empty() {
        profile.push_str("(deny file-read* file-write*\n");
        for target in &opts.core_deny {
            let p = escape_sbpl(&real(target));
            profile.push_str(&format!("  (subpath \"{p}\")\n  (literal \"{p}\")\n"));
        }
        profile.push_str(")\n");
    }
    profile
}

#[derive(Debug, Clone)]
struct SandboxPolicy {
    workspace: PathBuf,
    writable: Vec<PathBuf>,
    write_scope: Option<Vec<PathBuf>>,
}

fn prepare_policy(
    workspace: &Path,
    extra_writable: &[PathBuf],
    opts: &SandboxOptions,
) -> Result<SandboxPolicy, String> {
    let workspace = std::fs::canonicalize(workspace)
        .map_err(|e| format!("无法解析工作区真实路径：{e}"))?;
    if !workspace.is_dir() {
        return Err("命令工作目录不是目录".into());
    }
    let (writable, write_scope) = match &opts.write_scope {
        Some(raw_scope) => {
            let scopes = resolve_write_scope(&workspace, raw_scope)?;
            let writable = writable_roots_with_scope(extra_writable, &scopes);
            (writable, Some(scopes))
        }
        None => (writable_roots(&workspace, extra_writable), None),
    };
    Ok(SandboxPolicy {
        workspace,
        writable,
        write_scope,
    })
}

#[cfg(target_os = "macos")]
fn seatbelt_available() -> bool {
    Path::new("/usr/bin/sandbox-exec").exists()
}

/// Probe bubblewrap ONCE and cache the verdict.
///
/// `bwrap` can be installed yet unusable — unprivileged user namespaces disabled, a
/// restrictive AppArmor profile, an unusual container runtime. Checking only for the binary
/// would make every command fail. Actually running a trivial sandbox is the only honest test.
#[cfg(target_os = "linux")]
fn bubblewrap_available() -> bool {
    static PROBE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *PROBE.get_or_init(|| {
        let Some(program) = bubblewrap_program() else {
            return false;
        };
        let out = crate::process_util::command(&program)
            .args([
                "--ro-bind", "/", "/",
                "--dev", "/dev",
                "--proc", "/proc",
                "--",
                "/bin/true",
            ])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
        matches!(out, Ok(status) if status.success())
    })
}

/// Fixed system locations that may provide bubblewrap. Relative names are deliberately absent:
/// command capture later prepends workspace `node_modules/.bin` and venv directories to `PATH`,
/// so resolving a bare `bwrap` at spawn time would let the workspace replace the sandbox launcher.
#[cfg(target_os = "linux")]
const BWRAP_TRUSTED_CANDIDATES: &[&str] = &[
    "/usr/bin/bwrap",
    "/bin/bwrap",
    "/usr/local/bin/bwrap",
    "/run/current-system/sw/bin/bwrap",
];

#[cfg(target_os = "linux")]
const BWRAP_TRUSTED_DIRS: &[&str] = &[
    "/usr/bin",
    "/bin",
    "/usr/local/bin",
    "/run/current-system/sw/bin",
];

/// Accept only a canonical root-owned executable in a fixed system directory (or the immutable
/// Nix store). Reject symlinks that escape to user-writable locations as well as group/world
/// writable binaries and directories.
#[cfg(target_os = "linux")]
fn trusted_bubblewrap_candidate(candidate: &Path) -> Option<PathBuf> {
    use std::os::unix::fs::MetadataExt;

    let canonical = std::fs::canonicalize(candidate).ok()?;
    if canonical.file_name().and_then(|name| name.to_str()) != Some("bwrap") {
        return None;
    }
    let metadata = std::fs::metadata(&canonical).ok()?;
    if !metadata.is_file()
        || metadata.uid() != 0
        || metadata.mode() & 0o022 != 0
        || metadata.mode() & 0o111 == 0
    {
        return None;
    }
    let parent = canonical.parent()?;
    let parent_metadata = std::fs::metadata(parent).ok()?;
    if parent_metadata.uid() != 0 || parent_metadata.mode() & 0o022 != 0 {
        return None;
    }
    let fixed_system_dir = BWRAP_TRUSTED_DIRS.iter().any(|candidate| {
        std::fs::canonicalize(candidate)
            .ok()
            .is_some_and(|trusted| trusted == parent)
    });
    if !fixed_system_dir && !parent.starts_with("/nix/store") {
        return None;
    }
    Some(canonical)
}

/// Resolve bubblewrap once. The same frozen absolute path is used by availability probing, the
/// preflight probe, and the final execution plan.
#[cfg(target_os = "linux")]
fn bubblewrap_program() -> Option<PathBuf> {
    static PROGRAM: std::sync::OnceLock<Option<PathBuf>> = std::sync::OnceLock::new();
    PROGRAM
        .get_or_init(|| {
            BWRAP_TRUSTED_CANDIDATES
                .iter()
                .find_map(|candidate| trusted_bubblewrap_candidate(Path::new(candidate)))
        })
        .clone()
}

/// Whether this platform can confine commands at all.
pub fn available() -> bool {
    #[cfg(target_os = "macos")]
    {
        seatbelt_available()
    }
    #[cfg(target_os = "linux")]
    {
        bubblewrap_available()
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        false
    }
}

#[tauri::command]
pub fn sandbox_available() -> bool {
    available()
}

// NOTE: there is deliberately no `mechanism()` accessor here. Callers that need to report the
// confinement in effect read `Plan::kind` off the plan they actually ran (see `tasks.rs`), which
// is what happened rather than what is merely available — the two differ whenever a caller passes
// `sandbox: false`, and an accessor that re-probes would quietly contradict the result it labels.

/// Rewrite `shell -lc <command>` into a confined invocation.
///
/// Returns `None` when confinement is unavailable — the caller then runs the command exactly
/// as before. `None` must never be treated as "refuse to run".
pub fn wrap(
    shell: &str,
    shell_args: &[&str],
    command: &str,
    workspace: &Path,
    extra_writable: &[PathBuf],
) -> Option<SandboxPlan> {
    wrap_with_options(
        shell,
        shell_args,
        command,
        workspace,
        extra_writable,
        &SandboxOptions::default(),
    )
}

fn build_plan_from_policy(
    program: &str,
    args: &[&str],
    trailing_arg: Option<&str>,
    policy: &SandboxPolicy,
    opts: &SandboxOptions,
) -> Result<SandboxPlan, String> {
    #[cfg(target_os = "macos")]
    {
        let profile = match &policy.write_scope {
            Some(write_scope) => seatbelt_profile_for_policy(
                &policy.writable,
                Some(&policy.workspace),
                write_scope,
                opts,
            ),
            None => seatbelt_profile_with_options(&policy.writable, opts),
        };
        let mut plan_args = vec!["-p".to_string(), profile, program.to_string()];
        plan_args.extend(args.iter().map(|s| s.to_string()));
        if let Some(tail) = trailing_arg {
            plan_args.push(tail.to_string());
        }
        return Ok(SandboxPlan {
            program: "/usr/bin/sandbox-exec".to_string(),
            args: plan_args,
            kind: "seatbelt",
        });
    }

    #[cfg(target_os = "linux")]
    {
        let launcher = bubblewrap_program()
            .ok_or_else(|| "当前平台没有可信的系统 bubblewrap 启动器".to_string())?;
        return Ok(build_linux_plan(
            &launcher,
            program,
            args,
            trailing_arg,
            policy,
            opts,
        ));
    }

    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        let _ = (program, args, trailing_arg, policy, opts);
        Err("当前平台没有可用的真实命令沙箱".into())
    }
}

#[cfg(target_os = "linux")]
fn build_linux_plan(
    launcher: &Path,
    program: &str,
    args: &[&str],
    trailing_arg: Option<&str>,
    policy: &SandboxPolicy,
    opts: &SandboxOptions,
) -> SandboxPlan {
    let mut plan_args: Vec<String> = vec![
        "--ro-bind".into(), "/".into(), "/".into(),
        "--dev".into(), "/dev".into(),
        "--proc".into(), "/proc".into(),
    ];
    if opts.no_network {
        plan_args.push("--unshare-net".into());
    }
    for root in &policy.writable {
        // Bind only what exists: bwrap aborts on a missing source, which would turn one
        // absent cache directory into "no commands run at all".
        if root.exists() {
            let p = root.to_string_lossy().to_string();
            plan_args.push("--bind".into());
            plan_args.push(p.clone());
            plan_args.push(p);
        }
    }
    if let Some(write_scope) = &policy.write_scope {
        // The base writable roots can contain the workspace (for example `/tmp`). Re-bind the
        // workspace read-only, then layer the validated scopes back on top; later bwrap
        // mounts win, just like the last-match-wins SBPL rules on macOS.
        let ws = policy.workspace.to_string_lossy().to_string();
        plan_args.push("--ro-bind".into());
        plan_args.push(ws.clone());
        plan_args.push(ws);
        for root in write_scope {
            let p = root.to_string_lossy().to_string();
            plan_args.push("--bind".into());
            plan_args.push(p.clone());
            plan_args.push(p);
        }
    }
    // Carve the PATH directories and auto-executed configs back out. Later binds win in
    // bwrap, so this must come after every `--bind` above — same invariant as the SBPL
    // deny block on macOS.
    for hole in readonly_mounts(&policy.writable) {
        if hole.exists() {
            let p = hole.to_string_lossy().to_string();
            plan_args.push("--ro-bind".into());
            plan_args.push(p.clone());
            plan_args.push(p);
        }
    }
    for target in &opts.core_deny {
        let resolved = real(target);
        if resolved.is_dir() {
            plan_args.push("--tmpfs".into());
            plan_args.push(resolved.to_string_lossy().to_string());
        } else if resolved.is_file() {
            plan_args.push("--ro-bind".into());
            plan_args.push("/dev/null".into());
            plan_args.push(resolved.to_string_lossy().to_string());
        }
    }
    plan_args.push("--chdir".into());
    plan_args.push(policy.workspace.to_string_lossy().to_string());
    plan_args.push("--".into());
    plan_args.push(program.to_string());
    plan_args.extend(args.iter().map(|s| s.to_string()));
    if let Some(tail) = trailing_arg {
        plan_args.push(tail.to_string());
    }
    SandboxPlan {
        program: launcher.to_string_lossy().to_string(),
        args: plan_args,
        kind: "bubblewrap",
    }
}

fn build_plan_checked(
    program: &str,
    args: &[&str],
    trailing_arg: Option<&str>,
    workspace: &Path,
    extra_writable: &[PathBuf],
    opts: &SandboxOptions,
) -> Result<SandboxPlan, String> {
    if !available() {
        return Err("当前平台没有可用的真实命令沙箱".into());
    }
    let policy = prepare_policy(workspace, extra_writable, opts)?;
    build_plan_from_policy(program, args, trailing_arg, &policy, opts)
}

fn build_plan(
    program: &str,
    args: &[&str],
    trailing_arg: Option<&str>,
    workspace: &Path,
    extra_writable: &[PathBuf],
    opts: &SandboxOptions,
) -> Option<SandboxPlan> {
    build_plan_checked(program, args, trailing_arg, workspace, extra_writable, opts).ok()
}

pub fn wrap_with_options(
    shell: &str,
    shell_args: &[&str],
    command: &str,
    workspace: &Path,
    extra_writable: &[PathBuf],
    opts: &SandboxOptions,
) -> Option<SandboxPlan> {
    build_plan(shell, shell_args, Some(command), workspace, extra_writable, opts)
}

fn sandbox_probe_program() -> &'static str {
    #[cfg(target_os = "macos")]
    {
        "/usr/bin/true"
    }
    #[cfg(target_os = "linux")]
    {
        "/bin/true"
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        "/bin/true"
    }
}

fn ensure_sandbox_probe_succeeds<F>(run_probe: F) -> Result<(), String>
where
    F: FnOnce() -> std::io::Result<std::process::Output>,
{
    match run_probe() {
        Ok(output) if output.status.success() => Ok(()),
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let detail: String = stderr.trim().chars().take(512).collect();
            if detail.is_empty() {
                Err(format!("沙箱启动探针失败（{}）", output.status))
            } else {
                Err(format!("沙箱启动探针失败（{}）：{detail}", output.status))
            }
        }
        Err(error) => Err(format!("沙箱启动探针未能启动：{error}")),
    }
}

/// Build a confinement plan and prove the exact launcher/profile combination works before the
/// caller starts the user's command. Mandatory command execution must use this entry point:
/// `None` from the legacy `wrap*` helpers is not an acceptable fallback for a requested sandbox.
pub fn wrap_with_options_verified(
    shell: &str,
    shell_args: &[&str],
    command: &str,
    workspace: &Path,
    extra_writable: &[PathBuf],
    opts: &SandboxOptions,
) -> Result<SandboxPlan, String> {
    if !available() {
        return Err("当前平台没有可用的真实命令沙箱".into());
    }
    let policy = prepare_policy(workspace, extra_writable, opts)?;
    #[cfg(target_os = "linux")]
    {
        let roots = policy.write_scope.as_deref().unwrap_or_else(|| {
            if policy.writable.contains(&policy.workspace) {
                std::slice::from_ref(&policy.workspace)
            } else {
                &[]
            }
        });
        let mut denied = readonly_mounts(&policy.writable);
        denied.extend(opts.core_deny.iter().map(|path| real(path)));
        project_links::check(roots, &denied)?;
    }
    let plan = build_plan_from_policy(shell, shell_args, Some(command), &policy, opts)?;
    let probe = build_plan_from_policy(sandbox_probe_program(), &[], None, &policy, opts)?;
    ensure_sandbox_probe_succeeds(|| {
        crate::process_util::command(&probe.program)
            .args(&probe.args)
            .current_dir(&policy.workspace)
            .stdin(std::process::Stdio::null())
            .output()
    })?;
    Ok(plan)
}

/// Rewrite an interactive shell invocation (e.g. an agent-spawned PTY) into a write-confined
/// invocation sharing the same OS profile as `wrap_with_options`.
pub fn wrap_interactive(
    program: &str,
    args: &[&str],
    workspace: &Path,
    extra_writable: &[PathBuf],
    opts: &SandboxOptions,
) -> Option<SandboxPlan> {
    build_plan(program, args, None, workspace, extra_writable, opts)
}

/// Return true when the output shows the sandbox runtime itself failed to initialize/apply
/// (e.g. `sandbox-exec: sandbox_apply: Operation not permitted` under a nested seatbelt),
/// as opposed to the confined command being denied by the active policy.
pub fn is_sandbox_broken(output: &str) -> bool {
    let o = output.to_ascii_lowercase();
    o.contains("sandbox_apply:")
        || (o.contains("sandbox-exec:") && o.contains("sandbox_apply"))
        || o.contains("bwrap: setting up")
        || o.contains("bwrap: no permissions")
        || o.contains("bwrap: creating new namespace")
}

/// Does this output look like the active sandbox policy refusing a write/read/network operation,
/// rather than an ordinary failure or a broken sandbox launcher?
///
/// Used to tell the model (and the user) that retrying verbatim is pointless and the real
/// choice is "narrow the write target, or re-run this one command unconfined" — otherwise a
/// blocked `npm install -g` reads as a mysterious permissions bug and the agent thrashes.
pub fn is_policy_denial(output: &str) -> bool {
    if is_sandbox_broken(output) {
        return false;
    }
    let o = output.to_ascii_lowercase();
    o.contains("operation not permitted")
        || o.contains("deny file-write")
        || o.contains("deny file-read")
        || o.contains("network-outbound")
        || o.contains("bwrap:")
        || o.contains("read-only file system")
}

pub fn looks_like_denial(output: &str) -> bool {
    is_policy_denial(output)
}

#[cfg(test)]
mod tests {
    #[test]
    fn toolchains_and_credentials_remain_readonly_after_workspace_writes() {
        let _environment = crate::test_env::EnvGuard::set(&[]);
        let profile = super::seatbelt_profile_with_options(&[std::path::PathBuf::from("/workspace")], &super::SandboxOptions::default());
        let home = super::home_dir().unwrap();
        for relative in [".rustup/toolchains", ".gem/ruby", ".cargo/bin", ".pyenv", ".nvm", ".ssh", ".aws", ".gnupg"] {
            let escaped = super::escape_sbpl(&super::real(&home.join(relative)));
            let denial = profile.rfind("(deny file-write*").unwrap();
            assert!(profile[denial..].contains(&format!("(subpath \"{escaped}\")")), "missing protection for {relative}");
        }
    }
    use super::*;

    #[test]
    fn the_profile_allows_the_workspace_and_denies_everything_else_by_default() {
        let profile = seatbelt_profile(&[PathBuf::from("/Users/t/proj")]);
        // Order matters and is the whole correctness argument: allow-all, then deny writes,
        // then re-allow specific targets. Any other order silently allows every write.
        let allow_default = profile.find("(allow default)").unwrap();
        let deny_writes = profile.find("(deny file-write*)").unwrap();
        let allow_writes = profile.find("(allow file-write*").unwrap();
        assert!(allow_default < deny_writes && deny_writes < allow_writes);
        assert!(profile.contains("(subpath \"/Users/t/proj\")"));
    }

    #[test]
    fn profile_paths_are_escaped_so_a_quote_cannot_break_out_of_the_rule() {
        // A workspace directory may legitimately contain a quote or backslash. Unescaped, it
        // would terminate the SBPL string early and change the meaning of the profile.
        let evil = PathBuf::from("/tmp/we\"ird\\path");
        let profile = seatbelt_profile(&[evil.clone()]);
        assert!(profile.contains(r#"(subpath "/tmp/we\"ird\\path")"#));
        assert_eq!(escape_sbpl(&evil), r#"/tmp/we\"ird\\path"#);
    }

    #[test]
    fn package_manager_caches_are_writable_or_npm_install_cannot_run() {
        let _serial = crate::test_env::EnvGuard::serial();
        let home = match home_dir() {
            Some(h) => h,
            None => return,
        };
        let roots = writable_roots(Path::new("/"), &[]);
        for rel in [".npm", ".cargo", ".cache"] {
            assert!(
                roots.contains(&home.join(rel)),
                "{rel} must stay writable — npm/cargo fail outright without it"
            );
        }
    }

    #[test]
    fn a_root_workspace_does_not_make_everything_writable() {
        // 这是真发生过的那条：调用方传 cwd = "/"（市场里"查看仓库"那个按钮就是），
        // profile 的第一条规则于是变成 (allow file-write* (subpath "/"))——全盘可写，
        // ~/.ssh 在内——而 plan 仍然报 kind: "seatbelt"。会撒谎的沙箱比没有沙箱更糟，
        // 因为应用其余部分是照着那个标签做判断的。
        let roots = writable_roots(Path::new("/"), &[]);
        assert!(!roots.iter().any(|r| r == Path::new("/")), "/ 成了可写根");
        // 但沙箱本身不该塌掉：临时目录照旧可写，命令还能跑。
        assert!(!roots.is_empty());
        assert!(roots.iter().any(|r| r.starts_with("/private/tmp") || r.starts_with("/tmp")));
    }

    #[test]
    fn a_home_workspace_does_not_make_everything_writable() {
        let _serial = crate::test_env::EnvGuard::serial();
        let Some(home) = home_dir() else { return };
        let roots = writable_roots(&home, &[]);
        assert!(!roots.iter().any(|r| r == &real(&home)), "$HOME 整个成了可写根");
        // extra 也走同一道闸——否则这个洞只是挪到另一个参数上。
        let roots = writable_roots(&home.join("code/p"), &[PathBuf::from("/")]);
        assert!(!roots.iter().any(|r| r == Path::new("/")), "extra 里的 / 溜进去了");
    }

    #[test]
    fn path_directories_inside_the_writable_caches_are_carved_back_out() {
        let _serial = crate::test_env::EnvGuard::serial();
        let Some(home) = home_dir() else { return };
        let profile = seatbelt_profile(&writable_roots(&home.join("code/p"), &[]));
        // ~/.cargo 整个可写，意味着 ~/.cargo/bin（在 PATH 上）和 ~/.cargo/config.toml
        // （里面的 rustc-wrapper / [alias] 会被下一次 cargo build 执行）都可写——
        // 这正是这个模块声称要挡的持久化。
        let deny_at = profile.rfind("(deny file-write*\n").expect("没有 deny 收尾块");
        let allow_at = profile.find("(allow file-write*").unwrap();
        // 最后匹配者胜：deny 必须排在所有 allow 之后，否则等于没写。
        assert!(deny_at > allow_at, "deny 块排在 allow 前面，SBPL 里等于无效");
        assert!(deny_at > profile.find("(allow file-write-data").unwrap());
        for rel in [".cargo/bin", ".cargo/config.toml", ".gradle/init.d", ".bun/bin", ".m2/settings.xml"] {
            let p = home.join(rel);
            let p = escape_sbpl(&p);
            assert!(profile[deny_at..].contains(&format!("(subpath \"{p}\")")), "{rel} 没被挡");
            assert!(profile[deny_at..].contains(&format!("(literal \"{p}\")")), "{rel} 缺 literal 形式");
        }
        // 缓存本身还得可写，否则 npm install / cargo build 直接跑不了。
        assert!(profile[..deny_at].contains(&format!("(subpath \"{}\")", escape_sbpl(&home.join(".cargo")))));
    }

    #[test]
    fn credential_and_autostart_locations_are_never_writable() {
        let _serial = crate::test_env::EnvGuard::serial();
        let home = match home_dir() {
            Some(h) => h,
            None => return,
        };
        // A realistic workspace, not `/` — the workspace itself is writable by design, so
        // passing a root that CONTAINS the credential paths would only prove the obvious.
        let roots = writable_roots(&home.join("code/project"), &[]);
        // The persistence and credential paths this module exists to block. None of them may
        // appear as a writable root, and none may be a PARENT of one either — a writable
        // `~/.ssh/x` would be just as bad as a writable `~/.ssh`.
        for rel in [".ssh", ".gnupg", ".aws", ".zshrc", ".bashrc", ".profile", "Library/LaunchAgents"] {
            let forbidden = home.join(rel);
            assert!(
                !roots.iter().any(|r| r == &forbidden || r.starts_with(&forbidden)),
                "{rel} must never be writable inside the sandbox"
            );
        }
        // …and no rule may be broad enough to swallow them by accident.
        for broad in ["/", "/usr", "/etc", "/Library"] {
            assert!(
                !roots.iter().any(|r| r == Path::new(broad)),
                "{broad} must never become a writable root"
            );
        }
        assert!(
            !roots.iter().any(|r| r == &home.join(".rustup") || r == &home.join(".rustup/toolchains")),
            ".rustup root and toolchains must not be writable"
        );
        assert!(
            !roots.iter().any(|r| r == &home),
            "HOME itself must never be writable — only the curated caches under it"
        );
    }

    #[test]
    fn a_nonexistent_workspace_yields_no_plan_rather_than_a_profile_that_blocks_the_project() {
        let plan = wrap(
            "/bin/sh",
            &["-lc"],
            "echo hi",
            Path::new("/definitely/not/a/real/directory/xyzzy"),
            &[],
        );
        assert!(plan.is_none());
    }

    #[test]
    fn denial_detection_recognizes_the_real_messages_and_ignores_ordinary_failures() {
        assert!(looks_like_denial("/bin/sh: /Users/m/.zshrc: Operation not permitted"));
        assert!(looks_like_denial("bwrap: Can't bind mount"));
        assert!(looks_like_denial("EROFS: read-only file system"));
        assert!(!looks_like_denial("npm ERR! 404 Not Found"));
        assert!(!looks_like_denial("error[E0308]: mismatched types"));
    }

    #[test]
    fn sandbox_apply_failure_is_broken_not_policy_denial() {
        let nested_err = "sandbox-exec: sandbox_apply: Operation not permitted";
        assert!(is_sandbox_broken(nested_err));
        assert!(!is_policy_denial(nested_err));
        assert!(!looks_like_denial(nested_err));
    }

    #[cfg(target_os = "macos")]
    fn can_apply_seatbelt() -> bool {
        let ok = crate::process_util::command("/usr/bin/sandbox-exec")
            .args(["-p", "(version 1)(allow default)", "/usr/bin/true"])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .is_ok_and(|s| s.success());
        if !ok {
            eprintln!("SKIP: nested Seatbelt prevents sandbox_apply in this test environment");
        }
        ok
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_generated_plan_actually_confines_writes_on_this_machine() {
        let _serial = crate::test_env::EnvGuard::serial();
        // End-to-end: build a plan exactly the way the caller does and run it. A profile that
        // parses but does not confine is the failure mode unit tests on strings cannot catch.
        if !available() || !can_apply_seatbelt() {
            return;
        }
        let ws = std::env::temp_dir().join(format!("openlumind-sbtest-{}", std::process::id()));
        std::fs::create_dir_all(&ws).unwrap();
        let outside = std::env::temp_dir().join(format!("openlumind-sbtest-outside-{}", std::process::id()));
        let _ = std::fs::remove_file(&outside);

        let run = |script: &str| {
            let plan = wrap("/bin/sh", &["-c"], script, &ws, &[]).expect("a plan on macOS");
            crate::process_util::command(&plan.program)
                .args(&plan.args)
                // The profile grants the workspace by absolute path; the callers all set cwd
                // there too, and a relative write in the script needs it to resolve inside.
                .current_dir(&ws)
                .output()
                .expect("sandbox-exec runs")
        };

        // Inside the workspace: allowed.
        let inside = run("echo ok > inside.txt && cat inside.txt");
        assert!(inside.status.success(), "a write inside the workspace must succeed");
        assert_eq!(String::from_utf8_lossy(&inside.stdout).trim(), "ok");

        // Outside it: refused. `/var/folders` is writable wholesale, so probe a path that is
        // genuinely out of bounds — the user's HOME.
        let home_probe = home_dir().unwrap().join(".openlumind-sbtest-should-not-exist");
        let _ = std::fs::remove_file(&home_probe);
        let escaped = run(&format!("echo pwned > {}", home_probe.display()));
        assert!(!escaped.status.success(), "a write to HOME must be refused");
        assert!(!home_probe.exists(), "and must not have landed");
        assert!(looks_like_denial(&String::from_utf8_lossy(&escaped.stderr)));

        // Reads stay open — this is write confinement, not a jail.
        let read = run("head -c 3 /etc/hosts > read.txt && echo READ-OK");
        assert!(read.status.success(), "reads outside the workspace must still work");

        let _ = std::fs::remove_dir_all(&ws);
        let _ = std::fs::remove_file(&outside);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn wrap_interactive_confines_writes_without_trailing_command() {
        let _serial = crate::test_env::EnvGuard::serial();
        if !available() || !can_apply_seatbelt() {
            return;
        }
        let ws = std::env::temp_dir().join(format!("ol-pty-sbtest-{}", std::process::id()));
        std::fs::create_dir_all(&ws).unwrap();
        let plan = wrap_interactive("/bin/sh", &["-s"], &ws, &[], &SandboxOptions::default())
            .expect("interactive plan on macOS");
        assert_eq!(plan.kind, "seatbelt");
        let home_probe = home_dir().unwrap().join(".ol-pty-sbtest-should-not-exist");
        let _ = std::fs::remove_file(&home_probe);

        let mut child = crate::process_util::command(&plan.program)
            .args(&plan.args)
            .current_dir(&ws)
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .expect("interactive shell starts");
        {
            use std::io::Write;
            let stdin = child.stdin.as_mut().unwrap();
            writeln!(stdin, "echo ok > inside.txt").unwrap();
            writeln!(stdin, "echo pwned > {}", home_probe.display()).unwrap();
            writeln!(stdin, "exit").unwrap();
        }
        let out = child.wait_with_output().unwrap();
        assert!(ws.join("inside.txt").exists(), "workspace write must work: {:?}", out);
        assert!(!home_probe.exists(), "HOME write must be refused");
        assert!(is_policy_denial(&String::from_utf8_lossy(&out.stderr)));

        let _ = std::fs::remove_file(&home_probe);
        let _ = std::fs::remove_dir_all(&ws);
    }

    #[test]
    fn seatbelt_profile_emits_no_network_and_trailing_core_deny() {
        let opts = SandboxOptions {
            no_network: true,
            core_deny: vec![PathBuf::from("/Users/t/proj/secret")],
            ..SandboxOptions::default()
        };
        let profile = seatbelt_profile_with_options(&[PathBuf::from("/Users/t/proj")], &opts);
        assert!(profile.contains("(deny network*)"));
        assert!(profile.contains("(allow network-outbound (remote ip \"localhost:*\") (remote unix-socket))"));
        let allow_at = profile.find("(allow file-write*").unwrap();
        let core_at = profile.rfind("(deny file-read* file-write*").unwrap();
        assert!(core_at > allow_at, "coreDeny 必须在最后生效（last-match-wins）");
        assert!(profile[core_at..].contains("(subpath \"/Users/t/proj/secret\")"));
        assert!(profile[core_at..].contains("(literal \"/Users/t/proj/secret\")"));
    }

    #[test]
    fn write_scope_replaces_workspace_root_and_carves_shared_temp_root() {
        let _serial = crate::test_env::EnvGuard::serial();
        let root = std::env::temp_dir().join(format!(
            "ol-write-scope-policy-{}",
            uuid::Uuid::new_v4()
        ));
        let allowed = root.join("allowed");
        let blocked = root.join("blocked");
        std::fs::create_dir_all(&allowed).unwrap();
        std::fs::create_dir_all(&blocked).unwrap();
        let ws = std::fs::canonicalize(&root).unwrap();
        let allowed = std::fs::canonicalize(&allowed).unwrap();
        let blocked = std::fs::canonicalize(&blocked).unwrap();

        let opts = SandboxOptions {
            write_scope: Some(vec![PathBuf::from("allowed")]),
            ..SandboxOptions::default()
        };
        let policy = prepare_policy(&ws, &[], &opts).unwrap();
        assert_eq!(policy.write_scope.as_deref(), Some(&[allowed.clone()][..]));
        assert!(policy.writable.contains(&allowed));
        assert!(!policy.writable.contains(&ws));
        assert!(!policy.writable.contains(&blocked));

        let profile = seatbelt_profile_for_policy(
            &policy.writable,
            Some(&policy.workspace),
            policy.write_scope.as_deref().unwrap_or_default(),
            &opts,
        );
        let carve = format!(
            "(deny file-write*\n  (subpath \"{}\")",
            escape_sbpl(&policy.workspace)
        );
        let carve_at = profile.find(&carve).expect("workspace carve rule");
        let scope_allow = format!("(subpath \"{}\")", escape_sbpl(&allowed));
        let scope_at = profile[carve_at..]
            .find(&scope_allow)
            .map(|offset| carve_at + offset)
            .expect("scoped allow after workspace carve");
        assert!(carve_at < scope_at, "scope must be re-allowed after the carve");
        assert!(
            !profile.contains(&escape_sbpl(&blocked)),
            "an undeclared sibling must never appear as a writable root"
        );

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn empty_write_scope_denies_all_workspace_writes_but_keeps_temp_and_cache() {
        let _serial = crate::test_env::EnvGuard::serial();
        let root = std::env::temp_dir().join(format!(
            "ol-write-scope-empty-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let ws = std::fs::canonicalize(&root).unwrap();
        let opts = SandboxOptions {
            write_scope: Some(Vec::new()),
            ..SandboxOptions::default()
        };
        let policy = prepare_policy(&ws, &[], &opts).unwrap();
        assert_eq!(policy.write_scope.as_deref(), Some(&[][..]));
        assert!(!policy.writable.contains(&ws));
        assert!(
            policy
                .writable
                .iter()
                .any(|p| p == &real(&std::env::temp_dir())),
            "temp remains writable for ordinary toolchains"
        );

        let profile = seatbelt_profile_for_policy(
            &policy.writable,
            Some(&policy.workspace),
            &[],
            &opts,
        );
        let carve = format!(
            "(deny file-write*\n  (subpath \"{}\")",
            escape_sbpl(&policy.workspace)
        );
        let carve_at = profile.find(&carve).expect("workspace carve rule");
        assert!(
            profile[carve_at..].find("(allow file-write*").is_none(),
            "empty scope must not re-open any workspace path"
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn write_scope_rejects_invalid_escape_missing_and_non_directory_entries() {
        let _serial = crate::test_env::EnvGuard::serial();
        let root = std::env::temp_dir().join(format!(
            "ol-write-scope-invalid-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(root.join("allowed/nested")).unwrap();
        std::fs::write(root.join("allowed/file.txt"), b"x").unwrap();
        let ws = std::fs::canonicalize(&root).unwrap();

        for raw in [
            "",
            ".",
            "..",
            "../outside",
            "/tmp",
            "allowed/../allowed",
            "allowed//nested",
            "allowed/*",
            "allowed/.",
            "C:\\outside",
        ] {
            assert!(
                resolve_write_scope(&ws, &[PathBuf::from(raw)]).is_err(),
                "{raw:?} must be rejected"
            );
        }
        for raw in ["missing", "allowed/file.txt"] {
            assert!(
                resolve_write_scope(&ws, &[PathBuf::from(raw)]).is_err(),
                "{raw:?} must be rejected"
            );
        }

        let scopes = resolve_write_scope(
            &ws,
            &[
                PathBuf::from("./allowed/nested/"),
                PathBuf::from("allowed"),
            ],
        )
        .unwrap();
        assert_eq!(
            scopes,
            vec![std::fs::canonicalize(root.join("allowed")).unwrap()],
            "valid relative paths normalize and a parent subsumes its child"
        );

        #[cfg(unix)]
        {
            let outside = std::env::temp_dir().join(format!(
                "ol-write-scope-outside-{}",
                uuid::Uuid::new_v4()
            ));
            std::fs::create_dir_all(&outside).unwrap();
            std::os::unix::fs::symlink(&outside, root.join("escape")).unwrap();
            std::os::unix::fs::symlink(&root, root.join("root-link")).unwrap();
            assert!(
                resolve_write_scope(&ws, &[PathBuf::from("escape")]).is_err(),
                "symlink escaping the workspace must be rejected"
            );
            assert!(
                resolve_write_scope(&ws, &[PathBuf::from("root-link")]).is_err(),
                "a symlink back to the workspace root must not widen the whole project"
            );
            let _ = std::fs::remove_dir_all(outside);
        }

        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn sandbox_probe_spawn_and_nonzero_failures_are_rejected() {
        let spawn_err = ensure_sandbox_probe_succeeds(|| {
            Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "missing launcher",
            ))
        })
        .unwrap_err();
        assert!(spawn_err.contains("沙箱启动探针未能启动"));

        #[cfg(unix)]
        {
            let failed = ensure_sandbox_probe_succeeds(|| {
                std::process::Command::new("/bin/sh")
                    .args(["-c", "echo probe-failed >&2; exit 7"])
                    .stdin(std::process::Stdio::null())
                    .output()
            })
            .unwrap_err();
            assert!(failed.contains("沙箱启动探针失败"));
            assert!(failed.contains("probe-failed"));
        }
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn bubblewrap_launcher_resolution_rejects_workspace_shadow_and_stays_absolute() {
        let workspace = std::env::temp_dir().join(format!(
            "ol-bwrap-shadow-{}",
            uuid::Uuid::new_v4()
        ));
        let binary = workspace.join("node_modules/.bin/bwrap");
        std::fs::create_dir_all(binary.parent().unwrap()).unwrap();
        std::fs::write(&binary, b"#!/bin/sh\nexit 0\n").unwrap();
        {
            use std::os::unix::fs::PermissionsExt;
            let mut permissions = std::fs::metadata(&binary).unwrap().permissions();
            permissions.set_mode(0o755);
            std::fs::set_permissions(&binary, permissions).unwrap();
        }

        assert_eq!(
            trusted_bubblewrap_candidate(&binary),
            None,
            "a workspace-controlled bwrap must never become the sandbox launcher"
        );
        assert!(BWRAP_TRUSTED_CANDIDATES
            .iter()
            .all(|candidate| Path::new(candidate).is_absolute()));
        if let Some(program) = bubblewrap_program() {
            assert!(program.is_absolute());
            assert_eq!(program.file_name().and_then(|name| name.to_str()), Some("bwrap"));
        }

        let _ = std::fs::remove_dir_all(workspace);
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn bubblewrap_plan_only_unshares_network_when_lockdown_requests_it() {
        let workspace = std::env::temp_dir().join(format!(
            "ol-bwrap-network-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&workspace).unwrap();
        let workspace = std::fs::canonicalize(&workspace).unwrap();
        let policy = prepare_policy(&workspace, &[], &SandboxOptions::default()).unwrap();

        let denied = build_linux_plan(
            Path::new("/usr/bin/bwrap"),
            "/bin/sh",
            &["-lc"],
            Some("true"),
            &policy,
            &SandboxOptions {
                no_network: true,
                ..SandboxOptions::default()
            },
        );
        assert_eq!(denied.program, "/usr/bin/bwrap");
        assert_eq!(denied.kind, "bubblewrap");
        assert!(denied.args.iter().any(|arg| arg == "--unshare-net"));

        let approved = build_linux_plan(
            Path::new("/usr/bin/bwrap"),
            "/bin/sh",
            &["-lc"],
            Some("true"),
            &policy,
            &SandboxOptions::default(),
        );
        assert_eq!(approved.program, "/usr/bin/bwrap");
        assert!(!approved.args.iter().any(|arg| arg == "--unshare-net"));
        assert_eq!(approved.args[approved.args.len() - 6], "--chdir");
        assert_eq!(approved.args[approved.args.len() - 5], workspace.to_string_lossy());
        assert_eq!(approved.args[approved.args.len() - 4], "--");
        assert_eq!(approved.args[approved.args.len() - 3], "/bin/sh");
        assert_eq!(approved.args[approved.args.len() - 2], "-lc");
        assert_eq!(approved.args[approved.args.len() - 1], "true");

        let _ = std::fs::remove_dir_all(workspace);
    }
}
