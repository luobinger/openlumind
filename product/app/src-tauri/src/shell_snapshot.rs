//! Snapshot the user's interactive shell *functions* so the agent's commands can
//! call helpers defined in `.zshrc` / `.bashrc`.
//!
//! A process only sees the environment block it was started with. An agent command
//! runs in a one-shot login shell (`-lc`), which reads `.zprofile` / `.zlogin` but
//! **not** the interactive `.zshrc` where most people define their functions. So a
//! helper the user relies on in their own terminal is silently missing from the
//! agent's terminal. We capture the functions once (`typeset -f` / `declare -f`)
//! into one small file and source it at the start of every agent command.
//!
//! Boundaries (deliberately narrow):
//!   - only functions — never aliases, variables or the interactive prompt;
//!   - pure `autoload` stubs (completion internals) are dropped; they carry no body
//!     and only bloat the file;
//!   - written 0600 under `<app data>/shell-snapshot/<shell>.sh`;
//!   - loading is best-effort: a missing/empty snapshot means "no prefix", never an
//!     error, so a broken shell config can never block a command;
//!   - we source the *snapshot*, never re-run `.zshrc` at command time — a `.zshrc`
//!     that launches servers or prompts would otherwise run on every tool call.

use std::path::{Path, PathBuf};

const HEADER: &str = "# OpenLumind: interactive shell functions snapshotted for the agent's commands \
(src-tauri/src/shell_snapshot.rs). Auto-generated; do not edit.";

/// Shell kinds we know how to snapshot and the builtin that prints their functions.
fn dump_command(label: &str) -> Option<&'static str> {
    match label {
        "zsh" => Some("typeset -f"),
        "bash" => Some("declare -f"),
        _ => None,
    }
}

pub fn snapshot_dir() -> Result<PathBuf, String> {
    Ok(crate::mcp::app_dir()?.join("shell-snapshot"))
}

pub fn snapshot_path() -> Result<PathBuf, String> {
    let plan = crate::shell_env::plan();
    Ok(snapshot_dir()?.join(format!("{}.sh", plan.label)))
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotStatus {
    pub exists: bool,
    pub path: String,
    pub bytes: u64,
    pub functions: usize,
    pub updated_ms: i64,
}

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
        .min(i64::MAX as u128) as i64
}

/// A line that starts a function definition: `name () {` or `function name {`.
fn is_func_start(line: &str) -> bool {
    let t = line.trim_end();
    if t != line {
        // definitions from `typeset -f` / `declare -f` start at column 0
        return false;
    }
    if t.starts_with("function ") {
        return t.ends_with('{') || t.ends_with("() {");
    }
    // `name () {` / `name() {`
    if let Some(idx) = t.find("()") {
        let name = t[..idx].trim();
        let rest = t[idx + 2..].trim();
        return !name.is_empty()
            && name
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | ':' | '-' | '+'))
            && rest.starts_with('{');
    }
    false
}

/// True when the block body is nothing but an `autoload` stub, e.g.
/// `# undefined` + `builtin autoload -XUz /usr/share/zsh/...`.
fn is_autoload_stub(block: &[&str]) -> bool {
    let mut saw_autoload = false;
    for raw in block {
        let t = raw.trim();
        if t.is_empty()
            || t == "{"
            || t == "}"
            || t.starts_with('#')
            || t.ends_with("() {")
            || t.ends_with("()")
            || t.starts_with("function ")
        {
            continue;
        }
        if t.starts_with("builtin autoload") {
            saw_autoload = true;
            continue;
        }
        // Any real statement means this is not a pure stub.
        return false;
    }
    saw_autoload
}

/// Keep only real function definitions, dropping `autoload` stubs and any stray
/// prompt noise. Returns the reconstructed shell text (no header).
pub fn filter_functions(raw: &str) -> String {
    let lines: Vec<&str> = raw.lines().collect();
    let mut out = String::new();
    let mut i = 0;
    while i < lines.len() {
        if is_func_start(lines[i]) {
            let start = i;
            let mut depth: i32 = 0;
            let mut j = i;
            while j < lines.len() {
                depth += lines[j].matches('{').count() as i32
                    - lines[j].matches('}').count() as i32;
                j += 1;
                if depth <= 0 && j > start {
                    break;
                }
            }
            let block = &lines[start..j];
            if !is_autoload_stub(block) {
                for line in block {
                    out.push_str(line);
                    out.push('\n');
                }
            }
            i = j;
        } else {
            i += 1;
        }
    }
    out
}

/// Count top-level function definitions in a filtered snapshot body.
pub fn count_functions(body: &str) -> usize {
    body.lines().filter(|l| is_func_start(l)).count()
}

fn is_meaningful(body: &str) -> bool {
    body.lines()
        .any(|l| {
            let t = l.trim();
            !t.is_empty() && !t.starts_with('#')
        })
}

fn write_snapshot(path: &Path, body: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "shell snapshot path has no parent".to_string())?;
    std::fs::create_dir_all(parent)
        .map_err(|e| format!("cannot create shell-snapshot directory: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(parent, std::fs::Permissions::from_mode(0o700));
    }
    let mut text = String::with_capacity(HEADER.len() + body.len() + 2);
    text.push_str(HEADER);
    text.push('\n');
    text.push_str(body);
    let tmp = parent.join(format!(
        ".{}.{}.{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("snapshot.sh"),
        std::process::id(),
        now_millis()
    ));
    std::fs::write(&tmp, text.as_bytes())
        .map_err(|e| format!("shell snapshot temp write failed: {e}"))?;
    crate::data_permissions::secure_file(&tmp);
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("shell snapshot commit failed: {e}")
    })?;
    crate::data_permissions::secure_file(path);
    Ok(())
}

/// Re-capture the functions from the user's interactive shell. Best-effort: an
/// unsupported shell returns an empty-but-valid status rather than an error the
/// caller must handle.
pub fn refresh() -> Result<SnapshotStatus, String> {
    let plan = crate::shell_env::plan();
    let path = snapshot_path()?;
    if let Some(cmd) = dump_command(&plan.label) {
        match crate::shell_env::probe_shell(&plan.program, cmd, 8_000) {
            Some(bytes) => {
                let raw = String::from_utf8_lossy(&bytes);
                let body = filter_functions(&raw);
                write_snapshot(&path, &body)?;
            }
            None => {
                // Shell never returned (bad rc, blocked). Keep any previous snapshot
                // rather than wiping it; still report current state.
                return status_at(&path);
            }
        }
    }
    status_at(&path)
}

fn status_at(path: &Path) -> Result<SnapshotStatus, String> {
    match std::fs::metadata(path) {
        Ok(meta) => {
            let body = std::fs::read_to_string(path).unwrap_or_default();
            let functions = count_functions(&body);
            Ok(SnapshotStatus {
                exists: true,
                path: path.to_string_lossy().to_string(),
                bytes: meta.len(),
                functions,
                updated_ms: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map(|d| d.as_millis().min(i64::MAX as u128) as i64)
                    .unwrap_or(0),
            })
        }
        Err(_) => Ok(SnapshotStatus {
            exists: false,
            path: path.to_string_lossy().to_string(),
            bytes: 0,
            functions: 0,
            updated_ms: 0,
        }),
    }
}

pub fn status() -> Result<SnapshotStatus, String> {
    status_at(&snapshot_path()?)
}

/// The `source ...` snippet to prepend to an agent command, or `None` when there is
/// no usable snapshot. Shell-quotes the path so spaces/specials cannot break out.
pub fn prefix_for(path: &Path) -> Option<String> {
    let body = std::fs::read_to_string(path).ok()?;
    if !is_meaningful(&body) {
        return None;
    }
    let quoted = shell_single_quote(&path.to_string_lossy());
    // `2>/dev/null || true` keeps a stale snapshot from failing the command
    // (e.g. a function that references a module the user has since removed).
    Some(format!("source {quoted} 2>/dev/null || true; "))
}

/// Wrap the whole string in single quotes, escaping embedded single quotes.
fn shell_single_quote(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len() + 2);
    out.push('\'');
    for ch in raw.chars() {
        if ch == '\'' {
            out.push_str("'\\''");
        } else {
            out.push(ch);
        }
    }
    out.push('\'');
    out
}

/// Prepend the snapshot `source` line to a command. In tests this is a no-op so a
/// developer's real `~/.openlumind` snapshot can never perturb an assertion.
pub fn prefixed(command: &str) -> String {
    #[cfg(test)]
    {
        let _ = command;
        return command.to_string();
    }
    #[cfg(not(test))]
    {
        match snapshot_path().ok().and_then(|p| prefix_for(&p)) {
            Some(prefix) => format!("{prefix}{command}"),
            None => command.to_string(),
        }
    }
}

#[tauri::command]
pub fn shell_snapshot_refresh() -> Result<SnapshotStatus, String> {
    refresh()
}

#[tauri::command]
pub fn shell_snapshot_status() -> Result<SnapshotStatus, String> {
    status()
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = "\
__arguments () {
\t# undefined
\tbuiltin autoload -XUz /usr/share/zsh/5.9/functions
}
compinit () {
\t# undefined
\tbuiltin autoload -XUz /usr/share/zsh/5.9/functions
}
greet () {
\tprint -r -- \"hello $1\"
}
firecrawl () {
\tFIRECRAWL_API_KEY=\"$(api-pool get firecrawl)\" command firecrawl \"$@\"
}
";

    #[test]
    fn filters_out_autoload_stubs_and_keeps_user_functions() {
        let body = filter_functions(FIXTURE);
        assert!(body.contains("greet () {"), "{body}");
        assert!(body.contains("firecrawl () {"), "{body}");
        assert!(!body.contains("__arguments ()"), "autoload stub leaked: {body}");
        assert!(!body.contains("compinit ()"), "autoload stub leaked: {body}");
        assert_eq!(count_functions(&body), 2, "{body}");
    }

    #[test]
    fn single_quote_escaping_is_safe() {
        let quoted = shell_single_quote("/Users/a b/o'neil/zsh.sh");
        assert_eq!(quoted, "'/Users/a b/o'\\''neil/zsh.sh'");
    }

    #[test]
    fn prefix_is_none_for_missing_or_header_only_file() {
        let dir = std::env::temp_dir().join(format!("ol-snapshot-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let header_only = dir.join("empty.sh");
        std::fs::write(&header_only, format!("{HEADER}\n")).unwrap();
        assert!(prefix_for(&header_only).is_none());
        assert!(prefix_for(&dir.join("missing.sh")).is_none());

        let real = dir.join("real.sh");
        std::fs::write(&real, format!("{HEADER}\ngreet () {{\n\tprint hi\n}}\n")).unwrap();
        let prefix = prefix_for(&real).unwrap();
        assert!(prefix.starts_with("source '"), "{prefix}");
        assert!(prefix.ends_with("|| true; "), "{prefix}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn write_and_status_roundtrip() {
        let dir = std::env::temp_dir().join(format!("ol-snapshot-write-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let path = dir.join("zsh.sh");
        write_snapshot(&path, &filter_functions(FIXTURE)).unwrap();
        let status = status_at(&path).unwrap();
        assert!(status.exists);
        assert_eq!(status.functions, 2);
        assert!(status.bytes > 0);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "snapshot must be 0600, got {mode:o}");
        }
        assert!(prefix_for(&path).is_some());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn prefixed_is_noop_in_tests() {
        assert_eq!(prefixed("echo hi"), "echo hi");
    }
}
